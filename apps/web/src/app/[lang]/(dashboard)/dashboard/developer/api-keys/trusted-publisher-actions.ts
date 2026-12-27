"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { authenticated, type SafeSession } from "@/lib/auth-guard";
import { isRecentlyConfirmed } from "@/lib/recent-confirmation";
import {
  createTrustedPublisher,
  deleteTrustedPublisher,
  listTrustedPublishers,
  trustedPublisherDeadline,
  TrustedPublisherExistsError,
  TrustedPublisherLimitError,
  type GitHubRepositoryIds,
} from "@beutl/api/nuget/trusted-publishers";
import {
  parseNugetTrustedWorkflow,
  type ActionResult,
  type NugetTrustedWorkflow,
} from "@beutl/core";
import { startRetryableTransaction } from "@beutl/db";
import { getTranslation } from "@beutl/i18n";
import { addAuditLog, auditLogActions } from "@beutl/next/audit-log";
import { getLanguage } from "@beutl/next/language";
import type { TrustedPublisherSettings, TrustedPublisherSummary } from "./trusted-publisher-types";

const field = z.string().max(500);
const settings = z.object({
  repository: field,
  workflow: field,
  environment: field,
  packageIds: z.string().max(12000),
});

class TrustedPublisherError extends Error {
  constructor(public readonly code: "invalidSettings" | "notFound" | "signInAgain") {
    super(code);
  }
}

function errorKey(error: unknown): string {
  if (error instanceof TrustedPublisherError)
    return error.code === "signInAgain"
      ? "account:security.signInAgain"
      : `developer:trustedPublishing.errors.${error.code}`;
  if (error instanceof TrustedPublisherExistsError)
    return "developer:trustedPublishing.errors.alreadyExists";
  if (error instanceof TrustedPublisherLimitError)
    return "developer:trustedPublishing.errors.limitReached";
  console.error("Trusted publisher action failed", error);
  return "developer:trustedPublishing.errors.requestFailed";
}

async function action<T>(run: (session: SafeSession) => Promise<T>): Promise<ActionResult<T>> {
  const { t } = await getTranslation(await getLanguage());
  const result = await authenticated(async (session) => {
    try {
      return { success: true as const, data: await run(session) };
    } catch (error) {
      return { success: false as const, message: t(errorKey(error)) };
    }
  }, true);
  return !result.success && result.message === "Unauthenticated"
    ? { success: false, message: t("account:apiKeys.errors.unauthorized") }
    : result;
}

async function revalidate() {
  revalidatePath(`/${await getLanguage()}/dashboard/developer/api-keys`);
}

function summary(
  row: Awaited<ReturnType<typeof listTrustedPublishers>>[number],
): TrustedPublisherSummary {
  const deadline = trustedPublisherDeadline(row);
  return {
    id: row.id,
    repository: `${row.repositoryOwner}/${row.repository}`,
    workflow: row.workflow,
    environment: row.environment,
    packageIds: row.packageIds,
    confirmation: deadline && {
      deadline: deadline.toISOString(),
      expired: deadline <= new Date(),
    },
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
  };
}

/**
 * The numeric IDs of a public repository. Null for one that GitHub does not show to everyone, which the first
 * publication confirms instead: this server's own GitHub token may see private repositories that the user may not.
 */
async function findPublicRepository({
  repositoryOwner,
  repository,
}: NugetTrustedWorkflow): Promise<GitHubRepositoryIds | null> {
  try {
    const response = await fetch(`https://api.github.com/repos/${repositoryOwner}/${repository}`, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "beutl-web",
        ...(process.env.GITHUB_PAT ? { Authorization: `Bearer ${process.env.GITHUB_PAT}` } : {}),
      },
      cache: "no-store",
      // A renamed repository redirects, but its workflows never identify themselves by the old name.
      redirect: "manual",
      signal: AbortSignal.timeout(5000),
    });
    if (response.ok) {
      const body = z
        .object({ id: z.number(), private: z.boolean(), owner: z.object({ id: z.number() }) })
        .parse(await response.json());
      return body.private
        ? null
        : { repositoryId: String(body.id), repositoryOwnerId: String(body.owner.id) };
    }
    if (response.status !== 404 && response.status !== 301)
      console.error("Failed to look up a GitHub repository", response.status);
  } catch (error) {
    console.error("Failed to look up a GitHub repository", error);
  }
  return null;
}

export async function retrieveTrustedPublishers(): Promise<
  ActionResult<TrustedPublisherSummary[]>
> {
  return action(async ({ user }) => (await listTrustedPublishers(user.id)).map(summary));
}

export async function addTrustedPublisher(
  input: TrustedPublisherSettings,
): Promise<ActionResult<TrustedPublisherSummary>> {
  return action(async (session) => {
    const parsed = settings.safeParse(input);
    const workflow = parsed.success ? parseNugetTrustedWorkflow(parsed.data) : null;
    if (!workflow) throw new TrustedPublisherError("invalidSettings");
    if (!(await isRecentlyConfirmed(session))) throw new TrustedPublisherError("signInAgain");
    const userId = session.user.id;
    const row = await createTrustedPublisher(
      userId,
      workflow,
      await findPublicRepository(workflow),
      async (prisma, id) => {
        await addAuditLog({
          userId,
          action: auditLogActions.account.trustedPublisherCreated,
          details: `id: ${id}, repository: ${workflow.repositoryOwner}/${workflow.repository}, workflow: ${workflow.workflow}, environment: ${workflow.environment ?? ""}, packages: ${workflow.packageIds.join(" ")}`,
          prisma,
        });
      },
    );
    await revalidate();
    return summary(row);
  });
}

export async function removeTrustedPublisher(id: string): Promise<ActionResult> {
  return action(async ({ user }) => {
    const parsed = z.uuid().safeParse(id);
    if (!parsed.success) throw new TrustedPublisherError("notFound");
    await startRetryableTransaction(async (prisma) => {
      if (!(await deleteTrustedPublisher(prisma, user.id, parsed.data)))
        throw new TrustedPublisherError("notFound");
      await addAuditLog({
        userId: user.id,
        action: auditLogActions.account.trustedPublisherDeleted,
        details: `id: ${parsed.data}`,
        prisma,
      });
    });
    await revalidate();
    return undefined;
  });
}
