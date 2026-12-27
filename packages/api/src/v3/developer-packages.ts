import { Hono, type Context } from "hono";
import { z } from "zod";
import {
  applyPackageType,
  compareNugetVersions,
  getPackageType,
  InvalidNugetIdentityError,
  isReservedPackageTag,
  isValidPackageName,
  isValidReleaseTargetVersion,
  MAX_API_JSON_REQUEST_BYTES,
  normalizeNugetVersion,
  PACKAGE_DESCRIPTION_MAX_LENGTH,
  PACKAGE_DISPLAY_NAME_MAX_LENGTH,
  PACKAGE_NAME_MAX_LENGTH,
  PACKAGE_NAME_MIN_LENGTH,
  PACKAGE_SHORT_DESCRIPTION_MAX_LENGTH,
  PACKAGE_TAG_MAX_COUNT,
  PACKAGE_TAG_MAX_LENGTH,
  PACKAGE_TYPES,
  RELEASE_DESCRIPTION_MAX_LENGTH,
  RELEASE_TITLE_MAX_LENGTH,
  visiblePackageTags,
} from "@beutl/core";
import {
  appendDevPackageScreenshot,
  createDevPackage,
  deleteDevPackage,
  deleteDevPackageScreenshotAndFile,
  deleteReleaseWithStorageCleanup,
  findPackageNameConflict,
  findPackageOwnerByName,
  findReleasesForPackage,
  PackageIdentityReservedError,
  PackageScreenshotAudienceError,
  PackageScreenshotLimitError,
  refreshNugetPackageMetadata,
  ReleaseIdentityConflictError,
  reorderDevPackageScreenshots,
  replaceDevPackageIconFile,
  retrieveDevPackageByName,
  retrieveDevPackageScreenshots,
  retrieveDevPackagesByUserId,
  startRetryableTransaction,
  updateDevPackageDescription,
  updateDevPackageDisplay,
  updateDevPackagePublished,
  updateDevPackageTags,
  updateRelease,
  upsertPackageTranslations,
  upsertReleaseTranslations,
} from "@beutl/db";
import { availableLanguages, isAvailableLanguage } from "@beutl/i18n";
import { addRequestAuditLog, auditLogActions } from "../api/audit-log";
import { getUserId } from "../api/auth";
import { apiErrorResponse, type ApiErrorCode } from "../api/error";
import { readPackageImage, type PackageImage } from "../api/package-images";
import { isBodyLimitExceeded, parseJsonWithBodyLimit } from "../json-body";
import { getContentUrl } from "../content-url";
import { InvalidNugetPackageError, readNugetPackage, storedPackageReader } from "../nuget/archive";
import { createStorageOperations } from "../storage/files";

// The developer dashboard, as an API for the Beutl app (b-editor/beutl-web#394). The app calls it with its
// signed-in user's session so that its agent can manage that user's own projects: create, list and read them,
// edit their listing, icon, screenshots and releases, show or hide them, and delete them. Each change follows
// the dashboard's rules and writes the audit entry the dashboard writes for it. Pricing stays admin-only, and a
// release is still published with PUT /api/v3/packages.

type PackageAudience = "USER" | "DEVELOPMENT";
type OwnedPackage = { id: string; name: string; userId: string; audience: PackageAudience };
type DevPackageRow = NonNullable<Awaited<ReturnType<typeof retrieveDevPackageByName>>>;
type DevPackageSummaryRow = Awaited<ReturnType<typeof retrieveDevPackagesByUserId>>[number];

class PackageGoneError extends Error {}
class ReleaseGoneError extends Error {}
class ReleaseFileRequiredError extends Error {}
class TargetVersionRequiredError extends Error {}
class ScreenshotNotFoundError extends Error {}
class ScreenshotOrderMismatchError extends Error {}

// ---------------------------------------------------------------------------------------------------------------
// Requests

// A JSON type error names what the field must be, or says it is missing.
const expected = (what: string) => ({
  error: (issue: { input: unknown }) =>
    issue.input === undefined ? "is required" : `must be ${what}`,
});
const text = (max: number) =>
  z.string(expected("a string")).max(max, { error: `must be at most ${max} characters` });
// A translation's text: null or "" removes that language's text, which then falls back to English
// and to the original.
const translationText = (max: number) => text(max).nullable().optional();
const language = z
  .string(expected("a string"))
  .refine(isAvailableLanguage, { error: `must be one of: ${availableLanguages.join(", ")}` });

const createPackageBody = z.strictObject(
  {
    name: z.string(expected("a string")),
    audience: z.enum(["USER", "DEVELOPMENT"], { error: "must be USER or DEVELOPMENT" }).optional(),
  },
  expected("a JSON object"),
);

const packageTranslation = z.strictObject(
  {
    lang: language,
    displayName: translationText(PACKAGE_DISPLAY_NAME_MAX_LENGTH),
    shortDescription: translationText(PACKAGE_SHORT_DESCRIPTION_MAX_LENGTH),
    description: translationText(PACKAGE_DESCRIPTION_MAX_LENGTH),
  },
  expected("an object"),
);

const packagePatchBody = z.strictObject(
  {
    displayName: text(PACKAGE_DISPLAY_NAME_MAX_LENGTH).optional(),
    shortDescription: text(PACKAGE_SHORT_DESCRIPTION_MAX_LENGTH).optional(),
    description: text(PACKAGE_DESCRIPTION_MAX_LENGTH).optional(),
    tags: z
      .array(text(PACKAGE_TAG_MAX_LENGTH), expected("an array of strings"))
      .max(PACKAGE_TAG_MAX_COUNT, { error: `must have at most ${PACKAGE_TAG_MAX_COUNT} entries` })
      .optional(),
    packageType: z
      .enum(PACKAGE_TYPES, { error: `must be one of: ${PACKAGE_TYPES.join(", ")}` })
      .optional(),
    published: z.boolean(expected("true or false")).optional(),
    translations: z.array(packageTranslation, expected("an array")).optional(),
  },
  expected("a JSON object"),
);

// A DEVELOPMENT package is a NuGet library: its listing comes from the .nuspec of its newest release, and the
// dashboard leaves only its visibility and icon to edit.
const USER_PACKAGE_FIELDS = [
  "displayName",
  "shortDescription",
  "description",
  "tags",
  "packageType",
  "translations",
] as const;

const releaseTranslation = z.strictObject(
  {
    lang: language,
    description: translationText(RELEASE_DESCRIPTION_MAX_LENGTH),
  },
  expected("an object"),
);

const releasePatchBody = z.strictObject(
  {
    title: text(RELEASE_TITLE_MAX_LENGTH).optional(),
    description: text(RELEASE_DESCRIPTION_MAX_LENGTH).optional(),
    targetVersion: z
      .string(expected("a string"))
      .refine(isValidReleaseTargetVersion, {
        error: "must be a SemVer version or a NuGet version range",
      })
      .optional(),
    published: z.boolean(expected("true or false")).optional(),
    translations: z.array(releaseTranslation, expected("an array")).optional(),
  },
  expected("a JSON object"),
);

const screenshotOrderBody = z.strictObject(
  {
    ids: z.array(z.string(expected("a string")), expected("an array of strings")),
  },
  expected("a JSON object"),
);

function fieldPath(path: readonly PropertyKey[]): string {
  let field = "";
  for (const key of path) {
    if (typeof key === "number") field += `[${key}]`;
    else field += field ? `.${String(key)}` : String(key);
  }
  return field;
}

/** The first problem with a request body, as the field at fault and the rule it breaks. */
function describeIssue(error: z.ZodError): { field?: string; message: string } {
  const issue = error.issues[0];
  if (issue.code === "unrecognized_keys") {
    const field = fieldPath([...issue.path, issue.keys[0]]);
    return { field, message: `${field} is not a field of this request` };
  }
  const field = fieldPath(issue.path);
  return field
    ? { field, message: `${field} ${issue.message}` }
    : { message: `The request body ${issue.message}` };
}

async function failure(
  c: Context,
  code: ApiErrorCode,
  status: 400 | 401 | 403 | 404 | 409 | 413,
  details?: { message?: string; field?: string },
) {
  return c.json(await apiErrorResponse(code, details), status);
}

function invalidRequestBody(c: Context, message: string, field?: string) {
  return failure(c, "invalidRequestBody", 400, { message, field });
}

async function readJsonBody(c: Context): Promise<{ value: unknown } | Response> {
  try {
    return { value: await parseJsonWithBodyLimit<unknown>(c.req, MAX_API_JSON_REQUEST_BYTES) };
  } catch (error) {
    if (isBodyLimitExceeded(error)) return failure(c, "fileIsTooLarge", 413);
    return invalidRequestBody(c, "The request body must be JSON");
  }
}

/** Reads and validates a JSON body, or answers 400 naming the field at fault. */
async function parseBody<T extends z.ZodType>(
  c: Context,
  schema: T,
): Promise<{ data: z.output<T> } | Response> {
  const body = await readJsonBody(c);
  if (body instanceof Response) return body;
  const parsed = schema.safeParse(body.value);
  if (!parsed.success) {
    const { field, message } = describeIssue(parsed.error);
    return invalidRequestBody(c, message, field);
  }
  return { data: parsed.data };
}

/**
 * The signed-in user and the package `name` names, case-insensitively. Another user's package is 403 rather
 * than 404 on every route, so that the app can tell the user the ID is not theirs.
 */
async function authorize(
  c: Context,
  name: string,
): Promise<{ userId: string; pkg: OwnedPackage } | Response> {
  const userId = await getUserId(c);
  if (!userId) return failure(c, "authenticationIsRequired", 401);
  const pkg = await findPackageOwnerByName({ name });
  if (!pkg) return failure(c, "packageNotFound", 404);
  if (pkg.userId !== userId) return failure(c, "doNotHavePermissions", 403);
  return { userId, pkg };
}

function audit(c: Context, userId: string, action: string, details: string) {
  return addRequestAuditLog(c.req.raw, { userId, action, details });
}

function storage(c: Context) {
  return createStorageOperations({
    waitUntil: (task) => {
      // Workers have an execution context; local Hono tests do not.
      try {
        c.executionCtx.waitUntil(task);
      } catch {
        /* Durable cleanup still owns uncertain writes. */
      }
    },
  });
}

/** Reads an icon or screenshot body, or answers why it was refused. */
async function readImage(c: Context): Promise<PackageImage | Response> {
  const read = await readPackageImage(c.req.raw);
  if (read.kind === "tooLarge") return failure(c, "fileIsTooLarge", 413);
  if (read.kind === "invalid") return failure(c, "invalidImageFile", 400);
  return read.image;
}

function imageFile(pkg: OwnedPackage, role: "icon" | "screenshot", image: PackageImage) {
  return new File([image.bytes], `${pkg.name}-${role}.${image.extension}`, { type: image.type });
}

function normalizedNugetVersion(version: string): string | null {
  try {
    return normalizeNugetVersion(version);
  } catch (error) {
    if (error instanceof InvalidNugetIdentityError) return null;
    throw error;
  }
}

/** The release whose NuGet version is `version`'s, so that 1.0 finds 1.0.0. */
async function findRelease(packageId: string, version: string) {
  const wanted = normalizedNugetVersion(version);
  if (wanted === null) return null;
  const releases = await findReleasesForPackage({ packageId });
  return releases.find((release) => normalizedNugetVersion(release.version) === wanted) ?? null;
}

// ---------------------------------------------------------------------------------------------------------------
// Responses. Each object is built key by key: the Beutl client binds these exact shapes.

async function contentUrl(id: string, request: Request): Promise<string> {
  // getContentUrl answers null only for a missing id.
  return (await getContentUrl(id, request)) ?? "";
}

async function toScreenshot(id: string, request: Request) {
  return { id, url: await contentUrl(id, request) };
}

async function toDeveloperPackageSummary(pkg: DevPackageSummaryRow, request: Request) {
  const newest = pkg.Release.toSorted((a, b) => compareNugetVersions(b.version, a.version))[0];
  return {
    name: pkg.name,
    audience: pkg.audience,
    displayName: pkg.displayName ?? "",
    published: pkg.published,
    iconUrl: await getContentUrl(pkg.iconFile?.id, request),
    latestVersion: newest?.version ?? null,
    // Every release counts, hidden ones included, as on the dashboard.
    downloads: pkg.Release.reduce((sum, release) => sum + Number(release.downloads), 0),
  };
}

function toDeveloperRelease(release: DevPackageRow["Release"][number]) {
  return {
    version: release.version,
    title: release.title,
    description: release.description,
    targetVersion: release.targetVersion,
    published: release.published,
    hasFile: release.file !== null,
    downloads: Number(release.downloads),
    translations: release.ReleaseTranslation.filter((translation) =>
      isAvailableLanguage(translation.lang),
    ).map((translation) => ({ lang: translation.lang, description: translation.description })),
  };
}

async function toDeveloperPackage(pkg: DevPackageRow, request: Request) {
  return {
    name: pkg.name,
    audience: pkg.audience,
    published: pkg.published,
    displayName: pkg.displayName ?? "",
    shortDescription: pkg.shortDescription,
    description: pkg.description,
    packageType: getPackageType(pkg.tags),
    tags: visiblePackageTags(pkg.tags),
    iconUrl: await getContentUrl(pkg.iconFile?.id, request),
    screenshots: await Promise.all(
      pkg.PackageScreenshot.map((screenshot) => toScreenshot(screenshot.file.id, request)),
    ),
    translations: pkg.PackageTranslation.filter((translation) =>
      isAvailableLanguage(translation.lang),
    ).map((translation) => ({
      lang: translation.lang,
      displayName: translation.displayName,
      shortDescription: translation.shortDescription,
      description: translation.description,
    })),
    releases: pkg.Release.toSorted((a, b) => compareNugetVersions(b.version, a.version)).map(
      toDeveloperRelease,
    ),
  };
}

/** The owner's view of a package, read again after a change. */
async function developerPackage(c: Context, pkg: OwnedPackage) {
  const row = await retrieveDevPackageByName({ name: pkg.name, userId: pkg.userId });
  return row
    ? c.json(await toDeveloperPackage(row, c.req.raw))
    : failure(c, "packageNotFound", 404);
}

// ---------------------------------------------------------------------------------------------------------------
// Routes

const app = new Hono()
  .use("*", async (c, next) => {
    c.header("Cache-Control", "private, no-store");
    await next();
  })
  .get("/", async (c) => {
    const userId = await getUserId(c);
    if (!userId) return failure(c, "authenticationIsRequired", 401);
    const packages = await retrieveDevPackagesByUserId({ userId });
    return c.json(
      await Promise.all(packages.map((pkg) => toDeveloperPackageSummary(pkg, c.req.raw))),
    );
  })
  // Creates a hidden project, as the dashboard's "new project" form does.
  .post("/", async (c) => {
    const userId = await getUserId(c);
    if (!userId) return failure(c, "authenticationIsRequired", 401);
    const body = await parseBody(c, createPackageBody);
    if (body instanceof Response) return body;
    const { name, audience = "USER" } = body.data;
    if (!isValidPackageName(name)) {
      return failure(c, "invalidPackageName", 400, {
        field: "name",
        message: `name must be ${PACKAGE_NAME_MIN_LENGTH} to ${PACKAGE_NAME_MAX_LENGTH} characters of letters, digits and underscores, joined by single periods, underscores or hyphens`,
      });
    }

    const nameUnavailable = (reason: "taken" | "reserved") =>
      failure(c, "packageNameUnavailable", 409, {
        field: "name",
        message:
          reason === "taken"
            ? `Another package already has the ID ${name}.`
            : `The ID ${name} was published before and stays reserved, though its package was deleted.`,
      });
    const conflict = await findPackageNameConflict({ name });
    if (conflict) return nameUnavailable(conflict);
    let created: { id: string; name: string };
    try {
      created = await createDevPackage({ name, audience, userId });
    } catch (error) {
      // Another request took the ID between the check and the insert.
      if (error instanceof PackageIdentityReservedError) return nameUnavailable("reserved");
      if (error instanceof Error && "code" in error && error.code === "P2002") {
        return nameUnavailable("taken");
      }
      throw error;
    }
    await audit(
      c,
      userId,
      auditLogActions.developer.createPackage,
      `packageId: ${created.id}, name: ${name}`,
    );
    const row = await retrieveDevPackageByName({ name: created.name, userId });
    if (!row) return failure(c, "packageNotFound", 404);
    return c.json(await toDeveloperPackage(row, c.req.raw), 201);
  })
  .get("/:name", async (c) => {
    const access = await authorize(c, c.req.param("name"));
    if (access instanceof Response) return access;
    return developerPackage(c, access.pkg);
  })
  .patch("/:name", async (c) => {
    const access = await authorize(c, c.req.param("name"));
    if (access instanceof Response) return access;
    const { userId, pkg } = access;
    const body = await parseBody(c, packagePatchBody);
    if (body instanceof Response) return body;
    const patch = body.data;
    if (Object.keys(patch).length === 0) {
      return invalidRequestBody(c, "The request body must name at least one field to change");
    }
    if (pkg.audience !== "USER") {
      const field = USER_PACKAGE_FIELDS.find((key) => patch[key] !== undefined);
      if (field) {
        return invalidRequestBody(
          c,
          `${field} can be changed only on a USER package; a DEVELOPMENT package takes its listing from its .nuspec`,
          field,
        );
      }
    }
    // The visible tags, trimmed, without empty or repeated ones. The type markers are the server's to set.
    const tags = patch.tags && [
      ...new Set(patch.tags.map((tag) => tag.trim()).filter((tag) => tag.length > 0)),
    ];
    const reservedTag = tags?.find(isReservedPackageTag);
    if (reservedTag) {
      return invalidRequestBody(
        c,
        `tags must not include ${reservedTag}, which is reserved for the package type; set packageType instead`,
        "tags",
      );
    }

    let wasPublished: boolean;
    try {
      // Read, modify and write in one transaction: updateDevPackageDisplay takes the display name and the short
      // description together, and the tags carry both the visible tags and the type markers.
      wasPublished = await startRetryableTransaction(async (tx) => {
        const current = await tx.package.findUnique({
          where: { id: pkg.id },
          select: {
            userId: true,
            displayName: true,
            shortDescription: true,
            tags: true,
            published: true,
          },
        });
        if (!current || current.userId !== userId) throw new PackageGoneError();
        if (patch.displayName !== undefined || patch.shortDescription !== undefined) {
          await updateDevPackageDisplay({
            packageId: pkg.id,
            displayName: patch.displayName ?? current.displayName ?? "",
            shortDescription: patch.shortDescription ?? current.shortDescription,
            prisma: tx,
          });
        }
        if (patch.description !== undefined) {
          await updateDevPackageDescription({
            packageId: pkg.id,
            description: patch.description,
            prisma: tx,
          });
        }
        if (patch.translations) {
          await upsertPackageTranslations({
            packageId: pkg.id,
            translations: patch.translations,
            prisma: tx,
          });
        }
        if (tags !== undefined || patch.packageType !== undefined) {
          // tags never change the type, and packageType never drops a tag.
          await updateDevPackageTags({
            packageId: pkg.id,
            tags: applyPackageType(
              tags ?? current.tags,
              patch.packageType ?? getPackageType(current.tags),
            ),
            prisma: tx,
          });
        }
        if (patch.published !== undefined) {
          await updateDevPackagePublished({
            packageId: pkg.id,
            published: patch.published,
            prisma: tx,
          });
        }
        return current.published;
      });
    } catch (error) {
      if (error instanceof PackageGoneError) return failure(c, "packageNotFound", 404);
      throw error;
    }

    // The dashboard saves the listing and the visibility separately: a listing change writes updatePackage,
    // and a change of visibility writes publishPackage or unpublishPackage only when it flips.
    if (USER_PACKAGE_FIELDS.some((key) => patch[key] !== undefined)) {
      await audit(c, userId, auditLogActions.developer.updatePackage, `packageId: ${pkg.id}`);
    }
    if (patch.published !== undefined && patch.published !== wasPublished) {
      await audit(
        c,
        userId,
        patch.published
          ? auditLogActions.developer.publishPackage
          : auditLogActions.developer.unpublishPackage,
        `packageId: ${pkg.id}`,
      );
    }
    return developerPackage(c, pkg);
  })
  // Deletes the project with its releases, screenshots and icon, as the dashboard does. A published ID stays
  // reserved.
  .delete("/:name", async (c) => {
    const access = await authorize(c, c.req.param("name"));
    if (access instanceof Response) return access;
    const { userId, pkg } = access;
    await deleteDevPackage({ packageId: pkg.id });
    await audit(c, userId, auditLogActions.developer.deletePackage, `packageId: ${pkg.id}`);
    return c.body(null, 204);
  })
  .put("/:name/icon", async (c) => {
    const access = await authorize(c, c.req.param("name"));
    if (access instanceof Response) {
      await c.req.raw.body?.cancel();
      return access;
    }
    const { userId, pkg } = access;
    const image = await readImage(c);
    if (image instanceof Response) return image;
    const stored = await storage(c).createDedicatedStorageFile({
      file: imageFile(pkg, "icon", image),
      userId,
      // The new icon replaces the old one, which is deleted in the same commit.
      publish: async (tx, record) => {
        await replaceDevPackageIconFile({ packageId: pkg.id, fileId: record.id, prisma: tx });
      },
    });
    if (stored.kind !== "created") return failure(c, "storageQuotaExceeded", 413);
    await audit(c, userId, auditLogActions.developer.updatePackage, `packageId: ${pkg.id}`);
    return c.json({ iconUrl: await contentUrl(stored.record.id, c.req.raw) });
  })
  .post("/:name/screenshots", async (c) => {
    const access = await authorize(c, c.req.param("name"));
    if (access instanceof Response) {
      await c.req.raw.body?.cancel();
      return access;
    }
    const { userId, pkg } = access;
    if (pkg.audience !== "USER") {
      await c.req.raw.body?.cancel();
      return invalidRequestBody(c, "Only a USER package has screenshots");
    }
    const image = await readImage(c);
    if (image instanceof Response) return image;
    let stored;
    try {
      stored = await storage(c).createDedicatedStorageFile({
        file: imageFile(pkg, "screenshot", image),
        userId,
        publish: async (tx, record) => {
          await appendDevPackageScreenshot({ packageId: pkg.id, fileId: record.id, tx });
        },
      });
    } catch (error) {
      if (
        error instanceof PackageScreenshotLimitError ||
        error instanceof PackageScreenshotAudienceError
      ) {
        return invalidRequestBody(c, error.message);
      }
      throw error;
    }
    if (stored.kind !== "created") return failure(c, "storageQuotaExceeded", 413);
    await audit(c, userId, auditLogActions.developer.updatePackage, `packageId: ${pkg.id}`);
    return c.json(await toScreenshot(stored.record.id, c.req.raw), 201);
  })
  .put("/:name/screenshots/order", async (c) => {
    const access = await authorize(c, c.req.param("name"));
    if (access instanceof Response) return access;
    const { userId, pkg } = access;
    const body = await parseBody(c, screenshotOrderBody);
    if (body instanceof Response) return body;
    const { ids } = body.data;
    try {
      await startRetryableTransaction(async (tx) => {
        const current = await retrieveDevPackageScreenshots({ packageId: pkg.id, prisma: tx });
        const currentIds = new Set(current.map((screenshot) => screenshot.fileId));
        if (
          ids.length !== currentIds.size ||
          new Set(ids).size !== ids.length ||
          ids.some((id) => !currentIds.has(id))
        ) {
          throw new ScreenshotOrderMismatchError();
        }
        await reorderDevPackageScreenshots({
          packageId: pkg.id,
          orderedFileIds: ids,
          prisma: tx,
        });
      });
    } catch (error) {
      if (error instanceof ScreenshotOrderMismatchError) {
        return invalidRequestBody(c, "ids must list every current screenshot id once", "ids");
      }
      throw error;
    }
    await audit(c, userId, auditLogActions.developer.updatePackage, `packageId: ${pkg.id}`);
    const screenshots = await retrieveDevPackageScreenshots({ packageId: pkg.id });
    return c.json({
      screenshots: await Promise.all(
        screenshots.map((screenshot) => toScreenshot(screenshot.fileId, c.req.raw)),
      ),
    });
  })
  .delete("/:name/screenshots/:id", async (c) => {
    const access = await authorize(c, c.req.param("name"));
    if (access instanceof Response) return access;
    const { userId, pkg } = access;
    const fileId = c.req.param("id");
    try {
      await startRetryableTransaction(async (tx) => {
        const screenshot = await tx.packageScreenshot.findUnique({
          where: { packageId_fileId: { packageId: pkg.id, fileId } },
          select: { fileId: true },
        });
        if (!screenshot) throw new ScreenshotNotFoundError();
        await deleteDevPackageScreenshotAndFile({ packageId: pkg.id, fileId, prisma: tx });
      });
    } catch (error) {
      if (error instanceof ScreenshotNotFoundError) {
        return failure(c, "packageResourceNotFound", 404);
      }
      throw error;
    }
    await audit(c, userId, auditLogActions.developer.updatePackage, `packageId: ${pkg.id}`);
    return c.body(null, 204);
  })
  // The dashboard's release form without a file: the release keeps the file it has.
  .patch("/:name/releases/:version", async (c) => {
    const access = await authorize(c, c.req.param("name"));
    if (access instanceof Response) return access;
    const { userId, pkg } = access;
    const release = await findRelease(pkg.id, c.req.param("version"));
    if (!release) return failure(c, "releaseNotFound", 404);
    const body = await parseBody(c, releasePatchBody);
    if (body instanceof Response) return body;
    const patch = body.data;
    if (Object.keys(patch).length === 0) {
      return invalidRequestBody(c, "The request body must name at least one field to change");
    }

    let visibility: { was: boolean; is: boolean };
    try {
      visibility = await startRetryableTransaction(async (tx) => {
        const current = await tx.release.findUnique({
          where: { id: release.id },
          select: {
            packageId: true,
            version: true,
            title: true,
            description: true,
            targetVersion: true,
            published: true,
            artifactLocked: true,
            nugetMetadata: true,
            fileId: true,
            file: { select: { objectKey: true, size: true } },
          },
        });
        if (!current || current.packageId !== pkg.id) throw new ReleaseGoneError();
        // Beutl reads a store extension's target to decide whether it can be installed, so the dashboard saves no
        // release of one without it, whichever fields changed.
        const targetVersion = patch.targetVersion ?? current.targetVersion;
        if (pkg.audience === "USER" && targetVersion === "") throw new TargetVersionRequiredError();
        const published = patch.published ?? current.published;
        if (published && !current.file) throw new ReleaseFileRequiredError();
        // A draft migrated from the old dashboard has a file but no NuGet metadata yet. Read it from the file
        // before the release is published, as the dashboard does.
        const nuget =
          published &&
          !current.published &&
          !current.artifactLocked &&
          !current.nugetMetadata &&
          current.file
            ? await readNugetPackage(
                storedPackageReader(current.file.objectKey, Number(current.file.size)),
                { id: pkg.name, version: current.version },
              )
            : undefined;
        const updated = await updateRelease({
          id: release.id,
          title: patch.title ?? current.title,
          description: patch.description ?? current.description,
          targetVersion,
          published,
          fileId: current.fileId ?? undefined,
          nuget,
          prisma: tx,
        });
        if (patch.translations) {
          await upsertReleaseTranslations({
            releaseId: release.id,
            translations: patch.translations,
            prisma: tx,
          });
        }
        await refreshNugetPackageMetadata(tx, { id: pkg.id, audience: pkg.audience });
        return { was: current.published, is: updated.published };
      });
    } catch (error) {
      if (error instanceof ReleaseGoneError) return failure(c, "releaseNotFound", 404);
      if (error instanceof TargetVersionRequiredError) {
        return invalidRequestBody(
          c,
          "targetVersion cannot be empty on a USER package",
          "targetVersion",
        );
      }
      if (error instanceof ReleaseFileRequiredError) {
        return failure(c, "cannotPublishAReleaseThatDoesNotHaveAnAsset", 400);
      }
      if (error instanceof ReleaseIdentityConflictError) {
        return failure(c, "releaseVersionAlreadyExists", 409);
      }
      if (error instanceof InvalidNugetPackageError) return failure(c, "invalidPackageFile", 400);
      throw error;
    }

    await audit(c, userId, auditLogActions.developer.updateRelease, `releaseId: ${release.id}`);
    if (visibility.was !== visibility.is) {
      await audit(
        c,
        userId,
        visibility.is
          ? auditLogActions.developer.publishRelease
          : auditLogActions.developer.unpublishRelease,
        `releaseId: ${release.id}`,
      );
    }
    const row = await retrieveDevPackageByName({ name: pkg.name, userId });
    const updated = row?.Release.find((item) => item.id === release.id);
    if (!updated) return failure(c, "releaseNotFound", 404);
    return c.json(toDeveloperRelease(updated));
  })
  .delete("/:name/releases/:version", async (c) => {
    const access = await authorize(c, c.req.param("name"));
    if (access instanceof Response) return access;
    const { userId, pkg } = access;
    const release = await findRelease(pkg.id, c.req.param("version"));
    if (!release) return failure(c, "releaseNotFound", 404);
    await deleteReleaseWithStorageCleanup({ id: release.id, userId });
    await audit(c, userId, auditLogActions.developer.deleteRelease, `releaseId: ${release.id}`);
    return c.body(null, 204);
  });

export default app;
