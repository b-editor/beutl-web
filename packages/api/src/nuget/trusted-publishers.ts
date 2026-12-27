import { verifyWithJwks } from "hono/jwt";
import { z } from "zod";
import type { NugetTrustedWorkflow } from "@beutl/core";
import {
  getDb,
  isUniqueConstraintViolation,
  profileUserNameFilter,
  startRetryableTransaction,
  type PrismaTransaction,
} from "@beutl/db";
import { nugetSecret } from "./tokens";

const GITHUB_ISSUER = "https://token.actions.githubusercontent.com";
const DAY = 86400000;
const KEY_LIFETIME = 60 * 60_000;
/** How long a publisher may wait for GitHub to confirm its repository. */
const CONFIRMATION_LIFETIME = 7 * DAY;
export const TRUSTED_PUBLISHER_LIMIT = 50;

export class TrustedPublisherLimitError extends Error {}
export class TrustedPublisherExistsError extends Error {}
/** The OIDC token, or the workflow that it describes, may not publish. The message is for its bearer. */
export class TrustedPublishingError extends Error {}

const summarySelect = {
  id: true,
  repositoryOwner: true,
  repository: true,
  workflow: true,
  environment: true,
  packageIds: true,
  repositoryOwnerId: true,
  repositoryId: true,
  createdAt: true,
  lastUsedAt: true,
} as const;

type TrustedPublisher = Omit<NugetTrustedWorkflow, "packageIds"> & {
  repositoryOwnerId: string | null;
  repositoryId: string | null;
  createdAt: Date;
};

export type GitHubRepositoryIds = { repositoryOwnerId: string; repositoryId: string };

/** Until when the first exchange must confirm the repository; null once it is confirmed. */
export function trustedPublisherDeadline(
  publisher: Pick<TrustedPublisher, "repositoryId" | "createdAt">,
): Date | null {
  return publisher.repositoryId === null
    ? new Date(publisher.createdAt.getTime() + CONFIRMATION_LIFETIME)
    : null;
}

export async function listTrustedPublishers(userId: string) {
  return (await getDb()).nugetTrustedPublisher.findMany({
    where: { userId },
    select: summarySelect,
    orderBy: { createdAt: "desc" },
  });
}

// GitHub ignores the case of repository and environment names. As nuget.org does, ignore it in file names too.
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export async function createTrustedPublisher(
  userId: string,
  workflow: NugetTrustedWorkflow,
  ids: GitHubRepositoryIds | null,
  onCreated: (tx: PrismaTransaction, id: string) => Promise<void>,
) {
  return startRetryableTransaction(async (tx) => {
    const existing = await tx.nugetTrustedPublisher.findMany({
      where: { userId },
      select: summarySelect,
    });
    if (
      existing.some(
        (row) =>
          same(row.repositoryOwner, workflow.repositoryOwner) &&
          same(row.repository, workflow.repository) &&
          same(row.workflow, workflow.workflow) &&
          same(row.environment ?? "", workflow.environment ?? ""),
      )
    )
      throw new TrustedPublisherExistsError();
    if (existing.length >= TRUSTED_PUBLISHER_LIMIT) throw new TrustedPublisherLimitError();
    const row = await tx.nugetTrustedPublisher.create({
      data: { userId, ...workflow, ...ids },
      select: summarySelect,
    });
    await onCreated(tx, row.id);
    return row;
  });
}

/** Also deletes the keys that the publisher received, so a running workflow loses access at once. */
export async function deleteTrustedPublisher(tx: PrismaTransaction, userId: string, id: string) {
  const { count } = await tx.nugetTrustedPublisher.deleteMany({ where: { id, userId } });
  return count > 0;
}

// https://docs.github.com/en/actions/reference/security/oidc
const claimsSchema = z.object({
  exp: z.number(),
  jti: z.string().min(1),
  event_name: z.string(),
  repository: z.string().min(1),
  repository_id: z.string().min(1),
  repository_owner_id: z.string().min(1),
  job_workflow_ref: z.string().min(1),
  environment: z.string().optional(),
  run_id: z.string().optional(),
});
export type GitHubWorkflowClaims = z.infer<typeof claimsSchema>;

/** Reads the claims of a token that GitHub issued to a workflow run for this server. */
export async function verifyGitHubWorkflowToken(
  token: string,
  audience: string,
): Promise<GitHubWorkflowClaims> {
  // Fetched here, not by verifyWithJwks, to tell an outage of GitHub from an invalid token.
  const response = await fetch(`${GITHUB_ISSUER}/.well-known/jwks`, {
    signal: AbortSignal.timeout(10_000),
    // GitHub publishes a new key before it signs with it. The cache also absorbs invalid requests.
    cf: { cacheEverything: true, cacheTtl: 300 },
  } as RequestInit);
  if (!response.ok) throw new Error(`GitHub signing keys are unavailable (${response.status})`);
  const { keys } = (await response.json()) as {
    keys: NonNullable<Parameters<typeof verifyWithJwks>[1]["keys"]>;
  };
  let payload: unknown;
  try {
    payload = await verifyWithJwks(token, {
      keys,
      allowedAlgorithms: ["RS256"],
      // `iat` limits nothing, and the check has no tolerance for a clock that is behind GitHub's.
      verification: { iss: GITHUB_ISSUER, aud: audience, iat: false },
    });
  } catch {
    // Every reason is the bearer's to fix. Never log the token.
    throw new TrustedPublishingError(
      `The bearer token must be an unexpired GitHub Actions OIDC token for the audience ${audience}`,
    );
  }
  const claims = claimsSchema.safeParse(payload);
  if (!claims.success)
    throw new TrustedPublishingError("The token does not describe a GitHub Actions workflow run");
  // It runs with the rights of the base repository on behalf of whoever opened the pull request.
  if (claims.data.event_name === "pull_request_target")
    throw new TrustedPublishingError("Publishing on pull_request_target is not allowed");
  return claims.data;
}

function trusts(publisher: TrustedPublisher, claims: GitHubWorkflowClaims, now: Date): boolean {
  const repository = `${publisher.repositoryOwner}/${publisher.repository}`;
  const deadline = trustedPublisherDeadline(publisher);
  return (
    same(claims.repository, repository) &&
    (deadline
      ? deadline > now
      : claims.repository_id === publisher.repositoryId &&
        claims.repository_owner_id === publisher.repositoryOwnerId) &&
    // For a reusable workflow this is the file that runs the job, as on nuget.org.
    claims.job_workflow_ref
      .toLowerCase()
      .startsWith(`${repository}/.github/workflows/${publisher.workflow}@`.toLowerCase()) &&
    (publisher.environment === null || same(claims.environment ?? "", publisher.environment))
  );
}

/** Finds whom the workflow may publish for. An unknown user and an unknown workflow look the same. */
export async function findTrustedPublisher(userName: string, claims: GitHubWorkflowClaims) {
  const now = new Date();
  const publishers = await (
    await getDb()
  ).nugetTrustedPublisher.findMany({
    where: { user: { Profile: { userName: profileUserNameFilter(userName) } } },
    select: { ...summarySelect, userId: true },
    orderBy: { createdAt: "asc" },
  });
  const trusting = publishers.filter((publisher) => trusts(publisher, claims, now));
  // One made for the environment can have other packages than one for the workflow as a whole.
  return trusting.find((publisher) => publisher.environment !== null) ?? trusting[0] ?? null;
}

/** Exchanges the workflow's token for a push key. Null when the publisher is no longer the one found. */
export async function createTrustedPublisherKey(
  publisherId: string,
  claims: GitHubWorkflowClaims,
  onCreated: (tx: PrismaTransaction, userId: string, id: string) => Promise<void>,
) {
  const { secret, tokenHash, hint } = nugetSecret();
  try {
    return await startRetryableTransaction(async (tx) => {
      const now = new Date();
      const publisher = await tx.nugetTrustedPublisher.findUnique({
        where: { id: publisherId },
        select: { ...summarySelect, userId: true },
      });
      // Deleted, or confirmed for another repository of this name, since it was found.
      if (!publisher || !trusts(publisher, claims, now)) return null;
      await tx.nugetTrustedPublisher.update({
        where: { id: publisher.id },
        data: {
          repositoryOwnerId: claims.repository_owner_id,
          repositoryId: claims.repository_id,
          lastUsedAt: now,
        },
      });
      // Every run leaves a key. It must stay until its OIDC token, which lives for minutes, has expired too.
      await tx.nugetToken.deleteMany({
        where: {
          trustedPublisherId: publisher.id,
          expiresAt: { lt: new Date(now.getTime() - DAY) },
        },
      });
      const expiresAt = new Date(now.getTime() + KEY_LIFETIME);
      const row = await tx.nugetToken.create({
        data: {
          userId: publisher.userId,
          name: `${publisher.repositoryOwner}/${publisher.repository}`,
          canPush: true,
          tokenHash,
          hint,
          expiresAt,
          trustedPublisherId: publisher.id,
          oidcTokenId: claims.jti,
        },
        select: { id: true },
      });
      await onCreated(tx, publisher.userId, row.id);
      return { secret, expiresAt };
    });
  } catch (error) {
    if (isUniqueConstraintViolation(error))
      throw new TrustedPublishingError("The token was already exchanged for an API key");
    throw error;
  }
}
