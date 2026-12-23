"use server";

import { addAuditLog, auditLogActions } from "@beutl/next/audit-log";
import { getTranslation } from "@beutl/i18n";
import type { ActionResult } from "@beutl/core";
import {
  resumeStorageMultipartIntervention,
  resumeStorageUploadIntervention,
  startRetryableTransaction,
  terminalizeStorageMultipartIntervention,
  terminalizeStorageUploadIntervention,
} from "@beutl/db";
import { adminAction } from "@/lib/auth-guard";
import { RAW } from "@/lib/i18n";

function parseStorageInterventionInput(input: unknown) {
  if (!input || typeof input !== "object") return null;
  const value = input as Record<string, unknown>;
  if (
    typeof value.objectKey !== "string" ||
    typeof value.uploadId !== "string" ||
    typeof value.expectedRevision !== "number" ||
    typeof value.expectedInterventionAt !== "string"
  )
    return null;
  const expectedInterventionAt = new Date(value.expectedInterventionAt);
  return Number.isSafeInteger(value.expectedRevision) &&
    Number.isFinite(expectedInterventionAt.getTime())
    ? {
        objectKey: value.objectKey,
        uploadId: value.uploadId,
        expectedRevision: value.expectedRevision,
        expectedInterventionAt,
      }
    : null;
}

export async function resumeStorageMultipartCleanup(
  lang: string,
  input: unknown,
): Promise<ActionResult> {
  const { t } = await getTranslation(lang);
  return await adminAction(async (session) => {
    const parsed = parseStorageInterventionInput(input);
    if (!parsed) return { success: false, message: t("admin:interventions.messages.invalidInput") };
    const result = await startRetryableTransaction(async (tx) => {
      const transition = await resumeStorageMultipartIntervention({
        ...parsed,
        now: new Date(),
        prisma: tx,
      });
      if (transition.status === "conflict") return transition;
      await addAuditLog({
        userId: session.user.id,
        action: auditLogActions.admin.storageMultipartInterventionResumed,
        details: `objectKey: ${parsed.objectKey}, uploadId: ${parsed.uploadId}, revision: ${parsed.expectedRevision}->${transition.revision}`,
        prisma: tx,
      });
      return transition;
    });
    return result.status === "resumed"
      ? { success: true, message: t("admin:interventions.messages.multipartResumed") }
      : { success: false, message: t("admin:interventions.messages.resolutionChanged") };
  });
}

export async function terminalizeStorageMultipartCleanup(
  lang: string,
  input: unknown,
): Promise<ActionResult> {
  const { t } = await getTranslation(lang);
  return await adminAction(async (session) => {
    const parsed = parseStorageInterventionInput(input);
    const value = input as Record<string, unknown>;
    if (
      !parsed ||
      typeof value.operatorReason !== "string" ||
      value.operatorReason.trim().length < 10 ||
      typeof value.operatorEvidence !== "string" ||
      value.operatorEvidence.trim().length < 10
    ) {
      return {
        success: false,
        message: t("admin:interventions.messages.reasonAndEvidenceRequired"),
      };
    }
    const result = await startRetryableTransaction(async (tx) => {
      const transition = await terminalizeStorageMultipartIntervention({
        ...parsed,
        now: new Date(),
        operatorUserId: session.user.id,
        operatorReason: value.operatorReason as string,
        operatorEvidence: value.operatorEvidence as string,
        prisma: tx,
      });
      if (transition.status === "conflict" || transition.status === "unsafe") return transition;
      await addAuditLog({
        userId: session.user.id,
        action: auditLogActions.admin.storageMultipartInterventionTerminalized,
        details: `objectKey: ${parsed.objectKey}, uploadId: ${parsed.uploadId}, revision: ${parsed.expectedRevision}, reason: ${value.operatorReason}, evidence: ${value.operatorEvidence}`,
        prisma: tx,
      });
      return transition;
    });
    return result.status === "terminalized"
      ? { success: true, message: t("admin:interventions.messages.multipartTerminalized") }
      : { success: false, message: t("admin:interventions.messages.resolutionChanged") };
  });
}

function parseStorageUploadInterventionInput(input: unknown) {
  if (!input || typeof input !== "object") return null;
  const value = input as Record<string, unknown>;
  if (
    typeof value.id !== "string" ||
    typeof value.userId !== "string" ||
    typeof value.objectKey !== "string" ||
    typeof value.expectedRevision !== "number" ||
    typeof value.expectedInterventionAt !== "string"
  )
    return null;
  const expectedInterventionAt = new Date(value.expectedInterventionAt);
  return Number.isSafeInteger(value.expectedRevision) &&
    Number.isFinite(expectedInterventionAt.getTime())
    ? {
        id: value.id,
        userId: value.userId,
        objectKey: value.objectKey,
        uploadId: typeof value.uploadId === "string" ? value.uploadId : null,
        expectedRevision: value.expectedRevision,
        expectedInterventionAt,
      }
    : null;
}

export async function resumeStorageUploadInterventionAction(
  lang: string,
  input: unknown,
): Promise<ActionResult> {
  const { t } = await getTranslation(lang);
  return await adminAction(async (session) => {
    const parsed = parseStorageUploadInterventionInput(input);
    const value = input as Record<string, unknown>;
    if (
      !parsed ||
      typeof value.operatorReason !== "string" ||
      value.operatorReason.trim().length < 10 ||
      typeof value.operatorEvidence !== "string" ||
      value.operatorEvidence.trim().length < 10
    )
      return {
        success: false,
        message: t("admin:interventions.messages.reasonAndEvidenceRequired"),
      };
    const operatorReason = value.operatorReason;
    const operatorEvidence = value.operatorEvidence;
    const result = await startRetryableTransaction(async (tx) => {
      const transition = await resumeStorageUploadIntervention({
        ...parsed,
        operatorUserId: session.user.id,
        operatorReason,
        operatorEvidence,
        now: new Date(),
        prisma: tx,
      });
      if (transition.status === "conflict" || transition.status === "unsafe") return transition;
      await addAuditLog({
        userId: session.user.id,
        action: auditLogActions.admin.storageUploadInterventionResumed,
        details: `upload: ${parsed.id}, revision: ${parsed.expectedRevision}->${transition.revision}, reason: ${operatorReason}, evidence: ${operatorEvidence}`,
        prisma: tx,
      });
      return transition;
    });
    return result.status === "resumed"
      ? { success: true, message: t("admin:interventions.messages.uploadResumed") }
      : {
          success: false,
          message:
            result.status === "unsafe"
              ? t("admin:interventions.messages.unsafe", { reason: result.reason, ...RAW })
              : t("admin:interventions.messages.resolutionChanged"),
        };
  });
}

export async function terminalizeStorageUploadInterventionAction(
  lang: string,
  input: unknown,
): Promise<ActionResult> {
  const { t } = await getTranslation(lang);
  return await adminAction(async (session) => {
    const parsed = parseStorageUploadInterventionInput(input);
    const value = input as Record<string, unknown>;
    if (
      !parsed ||
      typeof value.operatorReason !== "string" ||
      value.operatorReason.trim().length < 10 ||
      typeof value.operatorEvidence !== "string" ||
      value.operatorEvidence.trim().length < 10
    )
      return {
        success: false,
        message: t("admin:interventions.messages.reasonAndEvidenceRequired"),
      };
    const result = await startRetryableTransaction(async (tx) => {
      const transition = await terminalizeStorageUploadIntervention({
        ...parsed,
        now: new Date(),
        operatorUserId: session.user.id,
        operatorReason: value.operatorReason as string,
        operatorEvidence: value.operatorEvidence as string,
        prisma: tx,
      });
      if (transition.status === "conflict" || transition.status === "unsafe") return transition;
      await addAuditLog({
        userId: session.user.id,
        action: auditLogActions.admin.storageUploadInterventionTerminalized,
        details: `upload: ${parsed.id}, revision: ${parsed.expectedRevision}, reason: ${value.operatorReason}, evidence: ${value.operatorEvidence}`,
        prisma: tx,
      });
      return transition;
    });
    return result.status === "terminalized"
      ? { success: true, message: t("admin:interventions.messages.uploadTerminalized") }
      : { success: false, message: t("admin:interventions.messages.resolutionChanged") };
  });
}
