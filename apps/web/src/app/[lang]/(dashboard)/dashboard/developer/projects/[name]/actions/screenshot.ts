"use server";

import { addAuditLog, auditLogActions } from "@beutl/next/audit-log";
import type { ActionResult } from "@beutl/core";
import { authenticated } from "@/lib/auth-guard";
import {
  appendDevPackageScreenshot,
  deleteDevPackageScreenshotAndFile,
  getPackageNameFromPackageId,
  PackageScreenshotAudienceError,
  PackageScreenshotLimitError,
  reorderDevPackageScreenshots,
  retrieveDevPackageScreenshots,
} from "@beutl/db";
import { getLanguage } from "@beutl/next/language";
import { getTranslation } from "@beutl/i18n";
import { revalidatePath } from "next/cache";
import { createDedicatedFile, sameUser, validatePackageImage } from "./_shared";

export async function addScreenshot(formData: FormData): Promise<ActionResult> {
  return await authenticated(async (session) => {
    const lang = await getLanguage();
    const { t } = await getTranslation(lang);
    const validated = await validatePackageImage(formData.get("file"), "screenshot", t);
    if (!validated.success) {
      return validated;
    }
    const id = formData.get("id");
    if (typeof id !== "string" || !id) {
      return { success: false, message: t("developer:errors.idNotFound") };
    }
    return await sameUser(id, session.user.id, t, async () => {
      const name = await getPackageNameFromPackageId({ packageId: id });
      let result;
      try {
        result = await createDedicatedFile(
          session.user.id,
          validated.file,
          t,
          async (tx, record) => {
            await appendDevPackageScreenshot({ packageId: id, fileId: record.id, tx });
          },
        );
      } catch (error) {
        if (
          error instanceof PackageScreenshotLimitError ||
          error instanceof PackageScreenshotAudienceError
        ) {
          return { success: false, message: t("developer:errors.invalidInput") };
        }
        throw error;
      }
      if (!result.success) {
        return result;
      }
      await addAuditLog({
        userId: session.user.id,
        action: auditLogActions.developer.updatePackage,
        details: `packageId: ${id}`,
      });
      revalidatePath(`/${lang}/dashboard/developer/projects/${name}`);
      return {
        success: true,
      };
    });
  });
}

export async function moveScreenshot({
  delta,
  packageId,
  fileId,
}: {
  delta: number;
  packageId: string;
  fileId: string;
}): Promise<ActionResult> {
  return await authenticated(async (session) => {
    const lang = await getLanguage();
    const { t } = await getTranslation(lang);
    return await sameUser(packageId, session.user.id, t, async () => {
      const name = await getPackageNameFromPackageId({ packageId });
      const sign = Math.sign(delta);
      const all = await retrieveDevPackageScreenshots({ packageId });

      const target = all.find((screenshot) => screenshot.fileId === fileId);
      if (!target) {
        return {
          success: false,
          message: t("developer:errors.fileNotFound"),
        };
      }

      const index = all.indexOf(target);
      if (index === 0 && sign < 0) {
        return {
          success: false,
          message: t("developer:screenshots.alreadyFirst"),
        };
      }
      if (index === all.length - 1 && sign > 0) {
        return {
          success: false,
          message: t("developer:screenshots.alreadyLast"),
        };
      }
      all.splice(index, 1);
      all.splice(index + sign, 0, target);
      await reorderDevPackageScreenshots({
        packageId,
        orderedFileIds: all.map((item) => item.fileId),
      });
      await addAuditLog({
        userId: session.user.id,
        action: auditLogActions.developer.updatePackage,
        details: `packageId: ${packageId}`,
      });
      revalidatePath(`/${lang}/dashboard/developer/projects/${name}`);
      return {
        success: true,
      };
    });
  });
}

export async function deleteScreenshot({
  packageId,
  fileId,
}: {
  packageId: string;
  fileId: string;
}): Promise<ActionResult> {
  return await authenticated(async (session) => {
    const lang = await getLanguage();
    const { t } = await getTranslation(lang);
    return await sameUser(packageId, session.user.id, t, async () => {
      const name = await getPackageNameFromPackageId({ packageId });
      await deleteDevPackageScreenshotAndFile({ packageId, fileId });
      await addAuditLog({
        userId: session.user.id,
        action: auditLogActions.developer.updatePackage,
        details: `packageId: ${packageId}`,
      });
      revalidatePath(`/${lang}/dashboard/developer/projects/${name}`);
      return {
        success: true,
      };
    });
  });
}
