import { Hono } from "hono";
import { defineMiddleware } from "hono/handler";
import { normalizeNugetId, normalizeNugetVersion } from "@beutl/core";
import {
  packageNameFilter,
  refreshNugetPackageMetadata,
  reservePublishedReleaseIdentity,
  startRetryableTransaction,
} from "@beutl/db";
import { authenticateNuget, coversPackage } from "../tokens";
import { consumeRateLimits } from "../../api/rate-limit";
import { NugetPackageScopeError, nugetPushLimits, pushNugetPackage } from "../push";
import type { NugetEnv } from "../protocol";

type PublishEnv = NugetEnv & { Variables: { publisherId: string; packageIds: string[] } };
const routes = new Hono<PublishEnv>();

const requirePushKey = defineMiddleware<PublishEnv>(async (c, next) => {
  const auth = await authenticateNuget(c.req.raw.headers);
  if (!auth?.canPush) {
    if (c.req.method === "PUT") await c.req.raw.body?.cancel();
    return c.json({ message: "A push-enabled API key is required" }, auth ? 403 : 401);
  }
  c.set("publisherId", auth.userId);
  c.set("packageIds", auth.packageIds);
  await next();
});

routes.put("/", requirePushKey, async (c) => {
  if (!(await consumeRateLimits(c, nugetPushLimits(c.get("publisherId"))))) {
    await c.req.raw.body?.cancel();
    return c.json({ message: "Too many pushes. Try again later." }, 429);
  }
  const result = await pushNugetPackage(c.req.raw, c.get("publisherId"), c.env?.execution, {
    packageIds: c.get("packageIds"),
  });
  return result.kind === "created"
    ? c.body(null, 201)
    : c.json({ message: "Storage quota exceeded" }, 413);
});

routes.on(["DELETE", "POST"], "/:id/:version", requirePushKey, async (c) => {
  const id = normalizeNugetId(c.req.param("id"));
  const version = normalizeNugetVersion(c.req.param("version"));
  if (!coversPackage(c.get("packageIds"), id)) throw new NugetPackageScopeError();
  const result = await startRetryableTransaction(async (tx) => {
    const pkg = await tx.package.findFirst({
      where: { name: packageNameFilter(id) },
      include: {
        Release: {
          where: { nugetVersion: version },
          select: { id: true, packageId: true, version: true, published: true, fileId: true },
        },
      },
    });
    if (!pkg) return 404;
    if (pkg.userId !== c.get("publisherId")) return 403;

    const release = pkg.Release.find(
      (candidate) => normalizeNugetVersion(candidate.version) === version,
    );
    if (!release?.published || !release.fileId) return 404;
    await reservePublishedReleaseIdentity(tx, release);
    await tx.release.update({
      where: { id: release.id },
      data: { nugetListed: c.req.method === "POST", artifactLocked: true },
    });
    await refreshNugetPackageMetadata(tx, pkg);
    return c.req.method === "DELETE" ? 204 : 200;
  });
  return c.body(null, result);
});

export default routes;
