"use server";

import { addAuditLog, auditLogActions } from "@beutl/next/audit-log";
import {
  type ActionResult,
  isAdmin,
  addUtcMonths,
  isActiveSubscription,
  isSubscriptionPlanId,
  SUBSCRIPTION_GRANT_MAX_YEARS,
  SUBSCRIPTION_GRANT_REASON_MAX_LENGTH,
} from "@beutl/core";
import { closeStripeCustomerForAdminAccountDeletion } from "@beutl/api/account-deletion-stripe";
import { createStripeClient } from "@beutl/api/stripe-client";
import { resolveLegacyPackageCheckoutMultiple } from "@beutl/api/billing/stripe-checkout-cleanups";
import { adminAction } from "@/lib/auth-guard";

import {
  claimPackageCheckoutInterventionById,
  createSubscriptionGrant,
  deleteUserById,
  drainUserStorageFiles,
  enqueueUserStorageCleanups,
  existsUserById,
  findAccountDeletionIntentByUserId,
  findCustomerByUserId,
  listSubscriptionsByUserId,
  prepareAccountDeletionOutboxes,
  reschedulePackageCheckoutIntervention,
  reserveAdminAccountDeletion,
  startRetryableTransaction,
  revokeAllUserSessions,
  revokeSubscriptionGrant,
} from "@beutl/db";
import { revalidatePath } from "next/cache";

export async function resolvePackageCheckoutMultiple(input: unknown): Promise<ActionResult> {
  return await adminAction(async (session) => {
    if (!input || typeof input !== "object")
      return { success: false, message: "Invalid resolver input" };
    const value = input as Record<string, unknown>;
    const attemptId = value.attemptId;
    const discoveryToken = value.discoveryToken;
    const choice = value.choice;
    if (
      typeof attemptId !== "string" ||
      typeof discoveryToken !== "string" ||
      (choice !== "all-refund" && typeof choice !== "string")
    )
      return { success: false, message: "Invalid resolver input" };
    const secret = process.env.STRIPE_SECRET_KEY;
    if (!secret) return { success: false, message: "Stripe is not configured" };
    const leaseToken = crypto.randomUUID();
    const attempt = await claimPackageCheckoutInterventionById({
      id: attemptId,
      discoveryToken,
      now: new Date(),
      leaseToken,
      leaseExpiresAt: new Date(Date.now() + 10 * 60_000),
    });
    if (!attempt) return { success: false, message: "Resolution is unavailable" };
    try {
      const result = await resolveLegacyPackageCheckoutMultiple({
        stripe: createStripeClient(secret),
        attempt,
        discoveryToken,
        recoveryLeaseToken: leaseToken,
        operatorUserId: session.user.id,
        choice:
          choice === "all-refund" ? { kind: "all-refund" } : { kind: "choose", sessionId: choice },
      });
      try {
        await addAuditLog({
          userId: session.user.id,
          action: auditLogActions.admin.packageCheckoutResolution,
          details: `attemptId: ${attempt.id}, discoveryToken: ${discoveryToken}, choice: ${choice}, refunds: ${result.refundCount}`,
        });
      } catch (error) {
        /* durable resolution operatorUserId remains authoritative */ console.error(
          "Package checkout resolution audit log failed",
          error,
        );
      }
      return { success: true, message: `Resolution scheduled (${result.refundCount} refunds)` };
    } catch (error) {
      await reschedulePackageCheckoutIntervention({
        id: attempt.id,
        discoveryToken,
        leaseToken,
        notBefore: new Date(),
        lastError: error instanceof Error ? error.message : "Resolution failed",
      });
      return {
        success: false,
        message: error instanceof Error ? error.message : "Resolution failed",
      };
    }
  });
}

export async function deleteUser({ userId }: { userId: string }): Promise<ActionResult> {
  return await adminAction(async (session) => {
    // Server Action の引数は型注釈が実行時に消えるため、値を検証してから永続化する。
    if (typeof userId !== "string" || userId.length === 0) {
      return { success: false, message: "Invalid user id" };
    }
    if (userId === session.user.id) {
      return { success: false, message: "You cannot delete your own account" };
    }
    if (isAdmin(userId)) {
      return {
        success: false,
        message: "You cannot delete an administrator account",
      };
    }

    // The intent is committed before any remote work and is deliberately kept
    // when closure fails. A later admin retry resumes the same remote saga.
    const reservation = await startRetryableTransaction(
      async (tx) => await reserveAdminAccountDeletion({ userId, prisma: tx }),
    );
    if (reservation.status !== "reserved") {
      const message =
        reservation.reason === "subscription"
          ? `Cancel this user's ${reservation.planId} subscription before deleting the account`
          : {
              "already-authorized": "Account deletion is already in progress",
              checkout:
                "Resolve this user's pending subscription checkout before deleting the account",
              customer: "Close this user's Stripe customer before deleting the account",
              provisioning: "Wait for this user's Stripe customer provisioning to settle",
            }[reservation.reason];
      return { success: false, message };
    }
    const intent = await findAccountDeletionIntentByUserId({ userId });
    if (!intent) {
      return { success: false, message: "Account deletion intent was not persisted" };
    }
    const closure = await closeStripeCustomerForAdminAccountDeletion({
      userId,
      stripeCustomerId: intent.stripeCustomerId,
      deletionAuthorizedAt: intent.authorizedAt,
    });
    if (closure.status === "owner-mismatch") {
      return { success: false, message: "Stripe customer ownership could not be verified" };
    }
    if (closure.status === "active-subscription") {
      return {
        success: false,
        message: "Cancel this user's active Stripe subscriptions before deleting the account",
      };
    }

    // 普通のファイルは先にページ単位で片付ける。Stripe 側はもう閉じているので、
    // ここから先はアカウントが消える一方で、次に消えるのがファイル。下の
    // カスケードには上限に依らない数のものだけが残る。
    await drainUserStorageFiles({ userId });
    const result = await startRetryableTransaction(async (tx) => {
      const currentIntent = await findAccountDeletionIntentByUserId({ userId, prisma: tx });
      if (!currentIntent) return { status: "already-completed" as const };
      // The remote closure ran outside this transaction. Revalidate the exact
      // intent snapshot and Customer identity before cascading rows; otherwise
      // a provisioning/mapping race could make a successful closure apply to
      // a newly assigned Customer.
      if (
        currentIntent.stripeCustomerId !== intent.stripeCustomerId ||
        closure.customerId !== currentIntent.stripeCustomerId
      ) {
        return { status: "blocked" as const, reason: "customer" as const };
      }
      // Any plan still granting something blocks deletion, and the plan is
      // named so the administrator knows which subscription to cancel.
      const live = (await listSubscriptionsByUserId({ userId, prisma: tx })).find(
        (row) => isSubscriptionPlanId(row.planId) && isActiveSubscription(row, row.planId),
      );
      if (live) {
        return { status: "blocked" as const, reason: "subscription" as const, planId: live.planId };
      }
      const provisioning = await tx.stripeCustomerProvisioning.findFirst({
        where: {
          userId,
          status: { in: ["pending", "mapping", "cleanup_required", "intervention"] },
        },
        select: { id: true },
      });
      if (provisioning) {
        return { status: "blocked" as const, reason: "provisioning" as const };
      }
      const mapping = await findCustomerByUserId({ userId, prisma: tx });
      if (mapping && mapping.stripeId !== currentIntent.stripeCustomerId) {
        return { status: "blocked" as const, reason: "customer" as const };
      }
      if (mapping && closure.status !== "closed" && closure.status !== "already-closed") {
        return { status: "blocked" as const, reason: "customer" as const };
      }
      // 本人が消すときと同じ後始末を、同じトランザクションで。行が消えたあとに
      // 外の持ちものを指す手掛かりは残らないので、R2 のオブジェクトの控えを消す前に
      // 取る。
      const prepared = await prepareAccountDeletionOutboxes({ userId, prisma: tx });
      if (prepared.unboundCheckoutRecoveries > 0) {
        return { status: "blocked" as const, reason: "checkout" as const };
      }
      if (prepared.customerProvisioningRecoveries > 0) {
        return { status: "blocked" as const, reason: "provisioning" as const };
      }
      await enqueueUserStorageCleanups({ userId, prisma: tx });
      await deleteUserById({ userId, prisma: tx });
      await addAuditLog({
        userId: session.user.id,
        action: auditLogActions.admin.userDeleted,
        details: `userId: ${userId}`,
        prisma: tx,
      });
      return { status: "deleted" as const };
    });
    if (result.status === "blocked") {
      const message =
        result.reason === "subscription"
          ? `Cancel this user's ${result.planId} subscription before deleting the account`
          : {
              checkout:
                "Resolve this user's pending subscription checkout before deleting the account",
              customer: "Close this user's Stripe customer before deleting the account",
              provisioning: "Wait for this user's Stripe customer provisioning to settle",
            }[result.reason];
      return { success: false, message };
    }
    if (result.status === "already-completed") return { success: true };
    // middleware が既定ロケールを rewrite するため、リクエストのパスから描画時のロケールを特定できない。
    // ルートパターンを指定して、全ロケールのキャッシュをまとめて破棄する。
    revalidatePath("/[lang]/admin/users", "page");
    revalidatePath("/[lang]/admin/users/[id]", "page");

    return { success: true };
  });
}

// 乗っ取りの疑いなどで、すべての端末からサインアウトさせ、発行済みの API キーも失効させる。
export async function revokeUserSessions({ userId }: { userId: string }): Promise<ActionResult> {
  return await adminAction(async (session) => {
    // Server Action の引数は型注釈が実行時に消えるため、値を検証してから永続化する。
    if (typeof userId !== "string" || userId.length === 0) {
      return { success: false, message: "Invalid user id" };
    }
    // 自分に使うと、この操作の直後に管理画面から締め出される。
    if (userId === session.user.id) {
      return { success: false, message: "You cannot revoke your own sessions here" };
    }

    const result = await startRetryableTransaction(async (tx) => {
      if (!(await existsUserById({ id: userId, prisma: tx }))) return null;
      const revoked = await revokeAllUserSessions({ userId, prisma: tx });
      await addAuditLog({
        userId: session.user.id,
        action: auditLogActions.admin.userSessionsRevoked,
        details: `userId: ${userId}, sessions: ${revoked.sessions}, refreshTokenFamilies: ${revoked.refreshTokenFamilies}, nativeDevices: ${revoked.nativeDevices}, nugetTokens: ${revoked.nugetTokens}, nugetTrustedPublishers: ${revoked.nugetTrustedPublishers}, gitAccessTokens: ${revoked.gitAccessTokens}`,
        prisma: tx,
      });
      return revoked;
    });
    if (!result) return { success: false, message: "User not found" };

    revalidatePath("/[lang]/admin/users/[id]", "page");
    return { success: true };
  });
}

// 管理画面の期間の選択肢。months は付与の開始から数える。until は画面が選んだ日の
// 終わりを時刻に直して送る。
type SubscriptionGrantTermInput =
  | { kind: "months"; months: number }
  | { kind: "until"; endsAt: string }
  | { kind: "indefinite" };

const MAX_GRANT_MONTHS = SUBSCRIPTION_GRANT_MAX_YEARS * 12;

// 付与の終了。null は無期限、undefined は入力が不正。
function resolveSubscriptionGrantEnd(term: unknown, startsAt: Date): Date | null | undefined {
  if (!term || typeof term !== "object") return undefined;
  const value = term as Record<string, unknown>;
  if (value.kind === "indefinite") return null;
  if (value.kind === "months") {
    const months = value.months;
    if (
      typeof months !== "number" ||
      !Number.isSafeInteger(months) ||
      months < 1 ||
      months > MAX_GRANT_MONTHS
    ) {
      return undefined;
    }
    return addUtcMonths(startsAt, months);
  }
  if (value.kind === "until" && typeof value.endsAt === "string") {
    const endsAt = new Date(value.endsAt);
    if (
      !Number.isFinite(endsAt.getTime()) ||
      endsAt.getTime() <= startsAt.getTime() ||
      endsAt.getTime() > addUtcMonths(startsAt, MAX_GRANT_MONTHS).getTime()
    ) {
      return undefined;
    }
    return endsAt;
  }
  return undefined;
}

// Stripe を通さずにプランの権利を与える。請求は無く、取り消すか期限が来るまで効く。
export async function grantSubscription({
  userId,
  planId,
  tier,
  term,
  reason,
}: {
  userId: string;
  planId: string;
  tier: string | null;
  term: SubscriptionGrantTermInput;
  reason: string;
}): Promise<ActionResult> {
  return await adminAction(async (session) => {
    // Server Action の引数は型注釈が実行時に消えるため、値を検証してから永続化する。
    if (typeof userId !== "string" || userId.length === 0) {
      return { success: false, message: "Invalid user id" };
    }
    if (!isSubscriptionPlanId(planId)) {
      return { success: false, message: "Invalid plan" };
    }
    if (tier !== null && typeof tier !== "string") {
      return { success: false, message: "Invalid tier" };
    }
    const trimmedReason = typeof reason === "string" ? reason.trim() : "";
    if (trimmedReason.length === 0 || trimmedReason.length > SUBSCRIPTION_GRANT_REASON_MAX_LENGTH) {
      return {
        success: false,
        message: `Enter a reason of up to ${SUBSCRIPTION_GRANT_REASON_MAX_LENGTH} characters`,
      };
    }
    const startsAt = new Date();
    const endsAt = resolveSubscriptionGrantEnd(term, startsAt);
    if (endsAt === undefined) {
      return { success: false, message: "Invalid grant period" };
    }

    const result = await startRetryableTransaction(async (tx) => {
      const created = await createSubscriptionGrant({
        userId,
        planId,
        tier,
        startsAt,
        endsAt,
        reason: trimmedReason,
        grantedByUserId: session.user.id,
        prisma: tx,
      });
      if (created.status === "created") {
        await addAuditLog({
          userId: session.user.id,
          action: auditLogActions.admin.subscriptionGranted,
          details: `userId: ${userId}, grantId: ${created.grant.id}, planId: ${planId}, tier: ${tier ?? "-"}, endsAt: ${endsAt?.toISOString() ?? "none"}, reason: ${trimmedReason}`,
          prisma: tx,
        });
      }
      return created;
    });
    if (result.status === "rejected") {
      const message = {
        "user-not-found": "User not found",
        "invalid-plan": "Invalid plan",
        "invalid-tier": "Invalid tier for this plan",
        "invalid-term": "Invalid grant period",
        "grant-exists": `This user already has a ${planId} grant in effect. Revoke it before granting again`,
        "subscription-open": `This user has a ${planId} subscription in Stripe. Cancel it before granting the plan`,
      }[result.reason];
      return { success: false, message };
    }

    revalidatePath("/[lang]/admin/users/[id]", "page");
    return { success: true };
  });
}

// 効いている付与をただちに止める。Stripe の契約には触れない。
export async function revokeGrantedSubscription({
  userId,
  grantId,
}: {
  userId: string;
  grantId: string;
}): Promise<ActionResult> {
  return await adminAction(async (session) => {
    if (typeof userId !== "string" || userId.length === 0) {
      return { success: false, message: "Invalid user id" };
    }
    if (typeof grantId !== "string" || grantId.length === 0) {
      return { success: false, message: "Invalid grant id" };
    }

    const revoked = await startRetryableTransaction(async (tx) => {
      const grant = await revokeSubscriptionGrant({
        grantId,
        userId,
        revokedByUserId: session.user.id,
        prisma: tx,
      });
      if (grant) {
        await addAuditLog({
          userId: session.user.id,
          action: auditLogActions.admin.subscriptionGrantRevoked,
          details: `userId: ${userId}, grantId: ${grant.id}, planId: ${grant.planId}, tier: ${grant.tier ?? "-"}`,
          prisma: tx,
        });
      }
      return grant;
    });
    if (!revoked) {
      return { success: false, message: "The grant is no longer in effect" };
    }

    revalidatePath("/[lang]/admin/users/[id]", "page");
    return { success: true };
  });
}
