import { isFeedbackCategory, isFeedbackStatus, listFeedback } from "@beutl/db";
import { formatTimestamp } from "@/lib/format";
import { getTranslation } from "@beutl/i18n";
import { FeedbackStatusSelect } from "./components";
import { FeedbackFilterForm } from "./filter";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@beutl/ui/ui/table";
import { Badge } from "@beutl/ui/ui/badge";
import { requireAdmin } from "@/lib/auth-guard";
import { fetchPaginated, parsePageParam } from "@/lib/pagination";
import { firstSearchParam } from "@/lib/search-params";
import { Pagination } from "@/components/admin/pagination";
import Link from "next/link";

const PAGE_SIZE = 20;

export default async function Page(props: {
  params: Promise<{ lang: string }>;
  searchParams: Promise<{
    status?: string | string[];
    category?: string | string[];
    page?: string | string[];
  }>;
}) {
  await requireAdmin();
  const params = await props.params;
  const { lang } = params;
  const searchParams = await props.searchParams;
  const status = firstSearchParam(searchParams.status);
  const category = firstSearchParam(searchParams.category);
  const { page } = searchParams;
  const { t } = await getTranslation(lang);
  const statusFilter = isFeedbackStatus(status) ? status : undefined;
  const categoryFilter = isFeedbackCategory(category) ? category : undefined;

  const { result, currentPage, totalPages } = await fetchPaginated(
    (pageNumber) =>
      listFeedback({
        status: statusFilter,
        category: categoryFilter,
        page: pageNumber,
        pageSize: PAGE_SIZE,
      }),
    parsePageParam(page),
    PAGE_SIZE,
  );

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">{t("admin:feedback.title")}</h1>
      </div>

      <FeedbackFilterForm lang={lang} status={statusFilter} category={categoryFilter} />

      {result.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("admin:feedback.noResults")}</p>
      ) : (
        <>
          <div className="rounded-md border">
            <Table className="min-w-[900px]">
              <TableHeader>
                <TableRow>
                  <TableHead>{t("admin:feedback.status")}</TableHead>
                  <TableHead>{t("admin:feedback.category")}</TableHead>
                  <TableHead>{t("admin:feedback.name")}</TableHead>
                  <TableHead>{t("admin:feedback.email")}</TableHead>
                  <TableHead>{t("admin:feedback.message")}</TableHead>
                  <TableHead>{t("admin:feedback.createdAt")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {result.items.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell>
                      <FeedbackStatusSelect
                        lang={lang}
                        feedbackId={item.id}
                        initialStatus={item.status}
                      />
                    </TableCell>
                    <TableCell>
                      <Badge variant="secondary">{t(`admin:category.${item.category}`)}</Badge>
                    </TableCell>
                    <TableCell>
                      {item.userId ? (
                        <Link
                          href={`/${lang}/admin/users/${item.userId}`}
                          className="underline-offset-4 hover:underline"
                        >
                          {item.name}
                        </Link>
                      ) : (
                        item.name
                      )}
                    </TableCell>
                    <TableCell>
                      <a
                        href={`mailto:${item.email}`}
                        className="text-sm underline-offset-4 hover:underline"
                      >
                        {item.email}
                      </a>
                    </TableCell>
                    <TableCell className="max-w-md align-top">
                      {/* 一覧では 1 行に収め、開くと全文を読めるようにする。 */}
                      <details>
                        <summary className="cursor-pointer truncate">{item.message}</summary>
                        <p className="mt-2 whitespace-pre-wrap break-words text-sm">
                          {item.message}
                        </p>
                      </details>
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {formatTimestamp(item.createdAt, lang)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          <Pagination
            basePath={`/${lang}/admin/feedback`}
            params={{ status: statusFilter, category: categoryFilter }}
            currentPage={currentPage}
            totalPages={totalPages}
            previousLabel={t("admin:common.previousPage")}
            nextLabel={t("admin:common.nextPage")}
          />
        </>
      )}
    </div>
  );
}
