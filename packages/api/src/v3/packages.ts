import { nugetFileUrl } from "../nuget/tickets";
import { Hono } from "hono";
import { addRequestAuditLog, auditLogActions } from "../api/audit-log";
import { getUserId } from "../api/auth";
import { apiErrorResponse } from "../api/error";
import { consumeRateLimits } from "../api/rate-limit";
import { guessCurrency } from "../currency";
import { getPackage, mapPackage } from "../api/packages-db";
import { findPackageBasicByName } from "@beutl/db";
import { findReleaseByPackageAndVersion, findReleasesForPackage } from "@beutl/db";
import { compareNugetVersions, localizedReleaseDescription } from "@beutl/core";
import { getLanguage } from "../lang-utils";
import { InvalidNugetIdentityError } from "@beutl/core";
import { ReleaseArtifactLockedError, ReleaseIdentityConflictError } from "@beutl/db";
import { InvalidNugetPackageError } from "../nuget/archive";
import {
  NugetOwnershipError,
  NugetPushTooLargeError,
  NugetUnknownPackageError,
  nugetPushLimits,
  NUGET_VERSIONS_PER_PACKAGE,
  NugetVersionLimitError,
  pushNugetPackage,
} from "../nuget/push";

const app = new Hono()
  .use("*", async (c, next) => {
    c.header("Cache-Control", "private, no-store");
    await next();
  })
  // Publishes a .nupkg as a new release of one of the signed-in user's projects, for the Beutl app, which sends it
  // with its session (b-editor/beutl-web#373). It is the NuGet push, so ownership, reserved IDs, versions taken
  // before and the size limit work as they do for `dotnet nuget push`, and a hidden project stays hidden. Unlike
  // the CLI, it never creates a project: an ID that is not one gets packageNotFound, and the app creates the
  // project first with POST /api/v3/developer/packages, which gives a store extension its audience.
  .put("/", async (c) => {
    const userId = await getUserId(c);
    if (!userId) {
      await c.req.raw.body?.cancel();
      return c.json(await apiErrorResponse("authenticationIsRequired"), 401);
    }
    if (!(await consumeRateLimits(c, nugetPushLimits(userId)))) {
      await c.req.raw.body?.cancel();
      return c.json(
        await apiErrorResponse("unknown", { message: "Too many pushes. Please try again later." }),
        429,
      );
    }
    try {
      const result = await pushNugetPackage(
        c.req.raw,
        userId,
        {
          waitUntil: (task) => {
            // Workers have an execution context; local Hono tests do not.
            try {
              c.executionCtx.waitUntil(task);
            } catch {
              /* Durable cleanup still owns uncertain writes. */
            }
          },
        },
        {
          requireExistingPackage: true,
          // Record the release as the dashboard records one it creates and publishes. With the app's approval
          // dialog gone (b-editor/beutl#5496), these entries are the record of what the app published.
          onPublished: async (release) => {
            await addRequestAuditLog(c.req.raw, {
              userId,
              action: auditLogActions.developer.createRelease,
              details: `packageId: ${release.packageId}, releaseId: ${release.id}, version: ${release.version}`,
            });
            await addRequestAuditLog(c.req.raw, {
              userId,
              action: auditLogActions.developer.publishRelease,
              details: `releaseId: ${release.id}`,
            });
          },
        },
      );
      return result.kind === "created"
        ? c.body(null, 201)
        : c.json(await apiErrorResponse("storageQuotaExceeded"), 413);
    } catch (error) {
      if (error instanceof NugetUnknownPackageError)
        return c.json(await apiErrorResponse("packageNotFound"), 404);
      if (error instanceof NugetOwnershipError)
        return c.json(await apiErrorResponse("doNotHavePermissions"), 403);
      if (
        error instanceof ReleaseIdentityConflictError ||
        error instanceof ReleaseArtifactLockedError ||
        (error instanceof Error && "code" in error && error.code === "P2002")
      ) {
        return c.json(await apiErrorResponse("releaseVersionAlreadyExists"), 409);
      }
      if (error instanceof NugetVersionLimitError)
        return c.json(
          await apiErrorResponse("unknown", {
            message: `A package can have at most ${NUGET_VERSIONS_PER_PACKAGE} versions.`,
          }),
          403,
        );
      if (error instanceof NugetPushTooLargeError)
        return c.json(await apiErrorResponse("fileIsTooLarge"), 413);
      if (error instanceof InvalidNugetPackageError || error instanceof InvalidNugetIdentityError) {
        return c.json(await apiErrorResponse("invalidPackageFile"), 400);
      }
      throw error;
    }
  })
  .get("/:name", async (c) => {
    const name = c.req.param("name");
    const userId = await getUserId(c);
    const currency = await guessCurrency(c.req.raw);
    const lang = c.req.query("lang") ?? (await getLanguage(c.req.raw));
    const pkg = await getPackage({
      query: {
        name: name,
      },
      userId: userId ?? undefined,
      currency: currency ?? undefined,
      lang,
    });
    if (!pkg) {
      return c.json(await apiErrorResponse("packageNotFound"), { status: 404 });
    }
    if (!pkg.published && pkg.userId !== userId) {
      return c.json(await apiErrorResponse("authenticationIsRequired"), {
        status: 401,
      });
    }

    return c.json(
      await mapPackage({
        userId: userId ?? undefined,
        currency: currency ?? undefined,
        pkg,
        request: c.req.raw,
        lang,
      }),
    );
  })
  .get("/:name/releases", async (c) => {
    const name = c.req.param("name");
    const userId = await getUserId(c);
    const lang = c.req.query("lang") ?? (await getLanguage(c.req.raw));
    const pkg = await findPackageBasicByName({ name });
    if (!pkg) {
      return c.json(await apiErrorResponse("packageNotFound"), { status: 404 });
    }
    if (!pkg.published && pkg.userId !== userId) {
      return c.json(await apiErrorResponse("authenticationIsRequired"), {
        status: 401,
      });
    }

    const published = pkg.userId === userId ? undefined : true;
    const releases = await findReleasesForPackage({
      packageId: pkg.id,
      published,
      lang,
    });
    releases.sort((a, b) => {
      return compareNugetVersions(b.version, a.version);
    });

    return c.json(
      await Promise.all(
        releases.map(async (r) => ({
          id: r.id,
          version: r.version,
          title: r.title,
          description: localizedReleaseDescription(r, lang),
          targetVersion: r.targetVersion,
          fileId: r.fileId,
          fileUrl: r.fileId ? await nugetFileUrl(r.fileId, userId) : null,
        })),
      ),
    );
  })
  .get("/:name/releases/:version", async (c) => {
    const name = c.req.param("name");
    const version = c.req.param("version");
    const userId = await getUserId(c);
    const lang = c.req.query("lang") ?? (await getLanguage(c.req.raw));

    const pkg = await findPackageBasicByName({ name });
    if (!pkg) {
      return c.json(await apiErrorResponse("packageNotFound"), { status: 404 });
    }
    if (!pkg.published && pkg.userId !== userId) {
      return c.json(await apiErrorResponse("authenticationIsRequired"), {
        status: 401,
      });
    }

    const release = await findReleaseByPackageAndVersion({
      packageId: pkg.id,
      version,
      lang,
    });
    if (!release) {
      return c.json(await apiErrorResponse("releaseNotFound"), { status: 404 });
    }
    if (!release.published && pkg.userId !== userId) {
      return c.json(await apiErrorResponse("authenticationIsRequired"), {
        status: 401,
      });
    }

    return c.json({
      id: release.id,
      version: release.version,
      title: release.title,
      description: localizedReleaseDescription(release, lang),
      targetVersion: release.targetVersion,
      fileId: release.fileId,
      fileUrl: release.fileId ? await nugetFileUrl(release.fileId, userId) : null,
    });
  });

export default app;
