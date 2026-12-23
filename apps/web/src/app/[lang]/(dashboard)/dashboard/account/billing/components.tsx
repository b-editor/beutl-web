// このファイルはサーバーコンポーネントの集まり。account 配下の他ページの
// components.tsx は "use client" だが、請求ページは表示だけでクライアント状態を
// 持たないのでサーバーのまま組む。
import {
  STORAGE_TIER_IDS,
  formatAmount,
  formatBytes,
  formatDate,
  type StorageTierId,
} from "@beutl/core";
import type { Translator } from "@beutl/i18n";
import { Alert, AlertDescription, AlertTitle } from "@beutl/ui/ui/alert";
import { Badge } from "@beutl/ui/ui/badge";
import { Separator } from "@beutl/ui/ui/separator";
import SubmitButton from "@beutl/ui/submit-button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@beutl/ui/ui/table";
import { AlertTriangle, ExternalLink } from "lucide-react";
import { SectionCard } from "@/components/dashboard/section-card";
import type { BillingHistoryEntry } from "@/lib/billing-history";
import { formatStoragePlanLabel } from "@/lib/storage-plan-label";
import { createPaymentMethodPortalLink } from "./actions";
import { createStorageCancelPortalLink } from "./storage-actions";
import { StorageTierDialog } from "./storage-tier-dialog";
import type {
  BillingSubscriptionEntry,
  BillingSubscriptionStatus,
  StorageTierPrices,
} from "./queries";

const STATUS_LABEL_KEY: Record<BillingSubscriptionStatus, string> = {
  active: "account:billing.statusActive",
  cancelScheduled: "account:billing.statusCancelScheduled",
  canceled: "account:billing.statusCanceled",
  needsAttention: "account:billing.statusNeedsAttention",
  none: "account:billing.statusNone",
  granted: "account:billing.statusGranted",
};

function statusVariant(status: BillingSubscriptionStatus) {
  if (status === "needsAttention") return "destructive" as const;
  if (status === "active" || status === "granted") return "default" as const;
  return "secondary" as const;
}

// 表の桁が揃わないと金額の比較ができないので、セル側で余白を持つ Table に
// カードの左右パディングを合わせる。
const EDGE_CELL = "first:pl-6 last:pr-6";

export function PlanSection({
  lang,
  t,
  subscription,
  storageQuota,
  storageTierPrices,
}: {
  lang: string;
  t: Translator;
  // null は未契約。加入できるティアを案内する。
  subscription: BillingSubscriptionEntry | null;
  storageQuota: { tier: StorageTierId | null; quotaBytes: number };
  storageTierPrices: StorageTierPrices;
}) {
  return (
    <SectionCard title={t("account:billing.subscription")}>
      <div className="flex flex-col gap-4">
        {subscription ? (
          <SubscriptionRow
            lang={lang}
            t={t}
            subscription={subscription}
            storageQuota={storageQuota}
            storageTierPrices={storageTierPrices}
          />
        ) : (
          <>
            <p className="text-sm text-muted-foreground">{t("account:billing.noSubscriptions")}</p>
            <Separator />
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="font-bold">{formatStoragePlanLabel(t, null)}</p>
                <p className="text-sm text-muted-foreground">
                  {t("account:storagePlan.description")}
                </p>
                {/* i18next escapes interpolated values for HTML, which
                    would turn the separator into an entity; React already
                    escapes text, so the list is rendered as JSX instead. */}
                <p className="text-sm text-muted-foreground">
                  {t("account:storagePlan.tierOptions")}:{" "}
                  {STORAGE_TIER_IDS.map((tier) => t(`account:billing.storageTier.${tier}`)).join(
                    " / ",
                  )}
                </p>
              </div>
              <StorageTierDialog lang={lang} currentTier={null} prices={storageTierPrices} />
            </div>
          </>
        )}
      </div>
    </SectionCard>
  );
}

function SubscriptionRow({
  lang,
  t,
  subscription,
  storageQuota,
  storageTierPrices,
}: {
  lang: string;
  t: Translator;
  subscription: BillingSubscriptionEntry;
  storageQuota: { tier: StorageTierId | null; quotaBytes: number };
  storageTierPrices: StorageTierPrices;
}) {
  return (
    <>
      {subscription.status === "needsAttention" && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>{t("account:billing.paymentActionRequired")}</AlertTitle>
          <AlertDescription>{t("account:billing.paymentActionRequiredNotice")}</AlertDescription>
        </Alert>
      )}
      <div className="flex flex-wrap items-start justify-between gap-4">
        {/* flex-1 min-w-0 が無いと、解約予告のような長い文でこの列が広がり、
            管理ボタンが下段に回り込む。 */}
        <div className="min-w-0 flex-1 basis-64">
          <div className="flex items-center gap-3">
            <p className="text-lg font-bold">{formatStoragePlanLabel(t, subscription.tier)}</p>
            <Badge variant={statusVariant(subscription.status)}>
              {t(STATUS_LABEL_KEY[subscription.status])}
            </Badge>
          </div>
          <p className="text-sm text-muted-foreground">
            {t("account:storagePlan.tierQuota", {
              quota: formatBytes(storageQuota.quotaBytes),
            })}
          </p>
          {subscription.status === "granted" ? (
            <>
              <p className="text-sm text-muted-foreground">
                {subscription.currentPeriodEnd
                  ? `${t("account:billing.accessEndsOn")}: ${formatDate(subscription.currentPeriodEnd, lang)}`
                  : t("account:billing.grantNoEndDate")}
              </p>
              <p className="text-sm text-muted-foreground">{t("account:billing.grantNotice")}</p>
            </>
          ) : (
            subscription.currentPeriodEnd && (
              <p className="text-sm text-muted-foreground">
                {subscription.status === "cancelScheduled"
                  ? t("account:billing.accessEndsOn")
                  : t("account:billing.nextBillingDate")}
                : {formatDate(subscription.currentPeriodEnd, lang)}
              </p>
            )
          )}
          {subscription.showCancellationNotice && (
            <p className="mt-1 text-sm text-amber-600 dark:text-amber-500">
              {t("account:storagePlan.cancelScheduledNotice")}
            </p>
          )}
        </div>
        {/* 付与には Stripe の契約が無いので、ティアの変更も管理も出さない。 */}
        {subscription.status !== "granted" && (
          <div className="flex flex-wrap gap-2">
            {subscription.status === "active" && subscription.tier !== null && (
              <StorageTierDialog
                lang={lang}
                currentTier={subscription.tier}
                prices={storageTierPrices}
              />
            )}
            <form action={createStorageCancelPortalLink}>
              <SubmitButton variant="outline">
                {t("account:billing.manageSubscription")}
              </SubmitButton>
            </form>
          </div>
        )}
      </div>
    </>
  );
}

export function PaymentMethodSection({
  t,
  hasStripeCustomer,
}: {
  t: Translator;
  hasStripeCustomer: boolean;
}) {
  return (
    <SectionCard
      title={t("account:billing.paymentMethod")}
      description={t("account:billing.paymentMethodDescription")}
      headerAction={
        // 顧客がまだ無い人にも出す。ポータルの payment_method_update フローは
        // 1 枚目のカードを登録する画面でもあるので、初回の登録もここから通る。
        <form action={createPaymentMethodPortalLink}>
          <SubmitButton variant="outline">{t("account:billing.changePaymentMethod")}</SubmitButton>
        </form>
      }
    >
      {hasStripeCustomer ? undefined : (
        <p className="text-sm text-muted-foreground">{t("account:billing.noPaymentMethodYet")}</p>
      )}
    </SectionCard>
  );
}

export function PaymentHistorySection({
  lang,
  t,
  entries,
}: {
  lang: string;
  t: Translator;
  entries: BillingHistoryEntry[];
}) {
  return (
    <SectionCard
      title={t("account:billing.paymentHistory")}
      description={t("account:billing.paymentHistoryDescription")}
      flush
    >
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className={EDGE_CELL}>{t("account:billing.historyDate")}</TableHead>
            <TableHead className={EDGE_CELL}>{t("account:billing.historyItem")}</TableHead>
            <TableHead className={`${EDGE_CELL} text-right`}>
              {t("account:billing.historyAmount")}
            </TableHead>
            <TableHead className={`${EDGE_CELL} text-right`}>
              {t("account:billing.historyDocument")}
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {entries.length === 0 ? (
            <TableRow>
              <TableCell colSpan={4} className={EDGE_CELL}>
                <p>{t("account:billing.paymentHistoryEmpty")}</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {t("account:billing.paymentHistoryEmptyHint")}
                </p>
              </TableCell>
            </TableRow>
          ) : (
            entries.map((entry) => (
              <TableRow key={entry.id}>
                <TableCell
                  className={`${EDGE_CELL} whitespace-nowrap align-top text-muted-foreground`}
                  title={entry.paidAt.toISOString()}
                >
                  {formatDate(entry.paidAt, lang)}
                </TableCell>
                <TableCell className={`${EDGE_CELL} align-top`}>
                  <p className="font-bold">{entry.product}</p>
                  {entry.detail && <p className="text-sm text-muted-foreground">{entry.detail}</p>}
                  {entry.reversalNote && (
                    <p className="text-sm text-amber-600 dark:text-amber-500">
                      {entry.reversalNote}
                    </p>
                  )}
                </TableCell>
                <TableCell
                  className={`${EDGE_CELL} whitespace-nowrap text-right align-top tabular-nums`}
                  title={entry.amount ? undefined : t("account:billing.amountUnavailableLabel")}
                >
                  {entry.amount
                    ? formatAmount(entry.amount.value, entry.amount.currency, lang)
                    : "—"}
                </TableCell>
                <TableCell className={`${EDGE_CELL} whitespace-nowrap text-right align-top`}>
                  {entry.document ? (
                    <a
                      className="inline-flex items-center gap-1 underline underline-offset-4"
                      href={entry.document.url}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {t(
                        entry.document.kind === "invoice"
                          ? "account:billing.viewInvoice"
                          : "account:billing.viewReceipt",
                      )}
                      <ExternalLink className="h-3 w-3" aria-hidden />
                    </a>
                  ) : (
                    "—"
                  )}
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </SectionCard>
  );
}
