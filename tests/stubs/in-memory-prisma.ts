// In-memory Prisma implementation for contract tests. It implements only the
// models used by @beutl/db for monthly usage, purchased credits, AI jobs,
// subscriptions, files, and settings sync documents.
//
// $transaction snapshots the store and restores it when the callback throws, so
// discard-on-failure is reproduced. What it does NOT reproduce is concurrency:
// transactions are serialized through one queue, so no test can observe an
// interleaving or provoke a serialization retry. A rule that depends on
// SERIALIZABLE ordering has to be checked against CockroachDB in
// tests/integration.

// Sorting and cursor predicates must use the same locale-independent ordering.
function compareStrings(left: string, right: string): number {
  return left === right ? 0 : left < right ? -1 : 1;
}

type CreditAccount = {
  userId: string;
  monthlyUsageUsed: number;
  usagePeriodStart: Date | null;
  usagePeriodEnd: Date | null;
  purchasedCredits: number;
  purchasedCreditDebt: number;
  createdAt: Date;
  updatedAt: Date;
};

type CreditTransaction = {
  id: string;
  userId: string;
  creditAmount: number;
  debtAmount: number;
  usageAmount: number;
  usagePeriodStart: Date | null;
  usagePeriodEnd: Date | null;
  kind: string;
  aiJobId: string | null;
  stripePaymentId: string | null;
  stripePaymentAmount: number | null;
  stripeCurrency: string | null;
  stripeSourcePaymentId: string | null;
  stripeReversalKind: string | null;
  stripeReversalId: string | null;
  stripeReversalRevision: number | null;
  topUpCheckoutAttemptId?: string | null;
  adminAdjustmentKey: string | null;
  createdAt: Date;
};

type StripeCreditReversal = {
  id: string;
  stripePaymentId: string;
  stripeReversalKind: string;
  stripeReversalId: string;
  stripeAmount: number;
  stripeCurrency: string;
  status: string;
  active: boolean;
  progressionRank: number;
  stripeEventId: string | null;
  stripeEventCreatedAt: Date | null;
  revision: number;
  createdAt: Date;
  updatedAt: Date;
};

type AiJob = {
  id: string;
  userId: string;
  kind: string;
  provider: string;
  providerJobId: string | null;
  idempotencyKeyHash: string | null;
  requestFingerprint: string | null;
  callbackNonceHash: string | null;
  status: string;
  inputParams: unknown;
  model: string | null;
  resultFileId: string | null;
  usageUnits: number;
  reservedUsageUnits: number | null;
  estimatedUsageUnits: number | null;
  usageUnitUsdMicros: number | null;
  usagePercent: number;
  providerCostUsdMicros: number | null;
  usageSettledAt: Date | null;
  error: string | null;
  providerPollLeaseExpiresAt: Date | null;
  finalizationToken: string | null;
  finalizationLeaseExpiresAt: Date | null;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

type AiStorageCleanup = {
  objectKey: string;
  aiJobId: string | null;
  leaseToken: string | null;
  state: string;
  notBefore: Date;
  createdAt: Date;
  updatedAt: Date;
};

type StorageMultipartCleanupRecord = {
  objectKey: string;
  uploadId: string;
  leaseToken: string | null;
  notBefore: Date;
  attempts: number;
  lastError: string | null;
  operatorUserId?: string | null;
  operatorReason?: string | null;
  operatorEvidence?: string | null;
  terminalizedAt?: Date | null;
  interventionAt: Date | null;
  status: string;
  revision: number;
  createdAt: Date;
  updatedAt: Date;
};

type AiSetting = {
  key: string;
  value: string;
  updatedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
};

type AiOperationModel = {
  operation: string;
  modelId: string;
  provider: string;
  usagePercent: number;
  priceUnits: number;
  displayName: string | null;
  sortOrder: number;
  enabled: boolean;
  updatedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
};

type AccountDeletionIntent = {
  identifier: string;
  tokenHash: string;
  userId: string;
  stripeCustomerId: string | null;
  authorizedAt: Date;
  expiresAt: Date;
};

type AiRemoteJobCleanup = {
  provider: string;
  providerJobId: string;
  notBefore: Date;
  leaseExpiresAt: Date | null;
  attempts: number;
  lastError: string | null;
  createdAt: Date;
  updatedAt: Date;
};

type Subscription = {
  userId: string;
  stripeSubscriptionId: string;
  status: string;
  planId: string;
  tier: string | null;
  billingOfferId: string | null;
  currentPeriodStart: Date | null;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  cancelAt: Date | null;
  stripeEventId: string | null;
  stripeEventCreatedAt: Date | null;
  stripeCanonicalObservedAt: Date | null;
  stripeObservationRank: string | null;
  createdAt: Date;
  updatedAt: Date;
};

type SubscriptionGrant = {
  id: string;
  userId: string;
  planId: string;
  tier: string | null;
  startsAt: Date;
  endsAt: Date | null;
  reason: string;
  grantedByUserId: string;
  revokedAt: Date | null;
  revokedByUserId: string | null;
  createdAt: Date;
  updatedAt: Date;
};

type SubscriptionGrantWhere = {
  id?: string;
  userId?: string;
  planId?: string;
  revokedAt?: null;
  startsAt?: { lte?: Date };
  OR?: Array<{ endsAt?: null | { gt?: Date } }>;
};

function matchesSubscriptionGrantWhere(
  grant: SubscriptionGrant,
  where: SubscriptionGrantWhere | undefined,
): boolean {
  return (
    (where?.id === undefined || grant.id === where.id) &&
    (where?.userId === undefined || grant.userId === where.userId) &&
    (where?.planId === undefined || grant.planId === where.planId) &&
    (where?.revokedAt === undefined || grant.revokedAt === null) &&
    (where?.startsAt?.lte === undefined ||
      grant.startsAt.getTime() <= where.startsAt.lte.getTime()) &&
    (where?.OR === undefined ||
      where.OR.some((clause) =>
        clause.endsAt === null
          ? grant.endsAt === null
          : clause.endsAt?.gt !== undefined &&
            grant.endsAt !== null &&
            grant.endsAt.getTime() > clause.endsAt.gt.getTime(),
      ))
  );
}

type SubscriptionCheckoutAttempt = {
  userId: string;
  planId: string;
  tier: string | null;
  checkoutKey: string;
  billingOfferId: string;
  stripeCheckoutSessionId: string | null;
  customerId: string | null;
  paramsJson: string | null;
  accountDeletionAt: Date | null;
  recoveryLeaseToken: string | null;
  recoveryLeaseExpiresAt: Date | null;
  recoveryAttempts: number;
  recoveryLastError: string | null;
  recoveryInterventionAt: Date | null;
  recoveryNotBefore: Date | null;
  recoveryCompletedAt: Date | null;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
};

type TopUpCheckoutAttempt = {
  id: string;
  ownerUserId: string;
  activeOwnerKey?: string | null;
  checkoutKey?: string;
  stripeCustomerId: string;
  billingOfferId: string;
  stripeCheckoutSessionId: string | null;
  stripePaymentIntentId: string | null;
  paramsJson?: string | null;
  createLeaseToken?: string | null;
  createLeaseExpiresAt?: Date | null;
  recoveryLeaseToken?: string | null;
  recoveryLeaseExpiresAt?: Date | null;
  recoveryAttempts?: number;
  recoveryLastError?: string | null;
  recoveryNotBefore?: Date | null;
  recoveryInterventionAt?: Date | null;
  status: string;
  expiresAt: Date;
  accountDeletionAt: Date | null;
  fulfilledAt: Date | null;
  refundId: string | null;
  refundStatus: string | null;
  refundStatusObservedAt: Date | null;
  refundTargetAmount: number | null;
  refundSucceededAmount: number;
  refundPendingAmount: number;
  refundCurrency: string | null;
  refundNotBefore: Date | null;
  refundLeaseToken: string | null;
  refundLeaseExpiresAt: Date | null;
  refundAttempts: number;
  refundLastError: string | null;
  refundInterventionAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

type TopUpDuplicateRefundAttempt = {
  id: string;
  topUpAttemptId: string;
  stripePaymentIntentId: string;
  stripeCustomerId: string;
  ownerUserId: string;
  billingOfferId: string;
  amount: number;
  currency: string;
  status: string;
  notBefore: Date;
  leaseToken: string | null;
  leaseExpiresAt: Date | null;
  attempts: number;
  refundId: string | null;
  refundedAmount: number;
  lastError: string | null;
  interventionAt?: Date | null;
  lastCanonicalCheckAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

type TopUpCheckoutResolution = {
  id: string;
  topUpAttemptId: string;
  ownerUserId: string;
  stripeCustomerId: string;
  billingOfferId: string;
  canonicalSessionId: string | null;
  canonicalPaymentIntentId?: string | null;
  expectedPaymentIntentIds: string;
  status: string;
  revision: number;
  lastError: string | null;
  operatorUserId?: string | null;
  operatorReason?: string | null;
  operatorEvidence?: string | null;
  operatorActionAt?: Date | null;
  operatorLeaseToken?: string | null;
  operatorLeaseExpiresAt?: Date | null;
  operatorAbsenceObservedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

type BillingRefundAttempt = {
  id: string;
  disposition: string;
  sourceKey: string;
  stripeCustomerId: string;
  stripeCheckoutSessionId: string;
  stripeSubscriptionId: string;
  stripeInvoiceId: string | null;
  stripePaymentIntentId: string | null;
  status: string;
  cancellationCompletedAt: Date | null;
  targetAmount: number | null;
  succeededAmount: number;
  pendingAmount: number;
  currency: string | null;
  refundId: string | null;
  refundStatus: string | null;
  refundStatusObservedAt: Date | null;
  notBefore: Date | null;
  leaseToken: string | null;
  leaseExpiresAt: Date | null;
  attempts: number;
  lastError: string | null;
  interventionAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

type FileRecord = {
  id: string;
  name: string;
  size: number;
  mimeType: string;
  objectKey: string;
  userId: string;
  sha256: string | null;
  visibility: string;
  createdAt: Date;
  updatedAt: Date;
  folderId?: string | null;
};

// The listing query's where clause, as the stub understands it.
type FileWhere = {
  id?: string | { in?: string[]; gt?: string };
  userId?: string;
  aiJobResult?: null;
  folderId?: string | null | { in: string[] };
  name?:
    | string
    | {
        contains?: string;
        startsWith?: string;
        endsWith?: string;
        gt?: string;
        mode?: "insensitive";
      };
  mimeType?: { equals?: string; startsWith?: string; in?: string[]; mode?: "insensitive" };
  visibility?: string | { not: string };
  OR?: FileWhere[];
  NOT?: FileWhere | FileWhere[];
};

type BillingOffer = {
  id: string;
  kind: string;
  stripePriceId: string;
  stripeProductId: string;
  unitAmount: number;
  currency: string;
  creditAmount: number | null;
  recurringInterval: string | null;
  recurringIntervalCount: number | null;
  tier?: string | null;
  checkoutEnabled: boolean;
  createdAt: Date;
  updatedAt: Date;
};

export type InMemoryPrismaState = {
  storageRevisions: Map<string, number>;
  gitRepositories: Map<
    string,
    {
      ownerId: string | null;
      deletedAt: Date | null;
      historyBytes: bigint;
      historyReservedBytes: bigint;
    }
  >;
  gitLfsStorage: Map<string, { ownerId: string; verified: boolean; size: bigint }>;
  billingOffers: Map<string, BillingOffer>;
  creditAccounts: Map<string, CreditAccount>;
  aiOperationModels: Map<string, AiOperationModel>;
  creditTransactions: CreditTransaction[];
  stripeCreditReversals: Map<string, StripeCreditReversal>;
  aiJobs: Map<string, AiJob>;
  aiStorageCleanups: Map<string, AiStorageCleanup>;
  storageMultipartCleanups: Map<string, StorageMultipartCleanupRecord>;
  aiSettings: Map<string, AiSetting>;
  accountDeletionIntents: Map<string, AccountDeletionIntent>;
  aiRemoteJobCleanups: Map<string, AiRemoteJobCleanup>;
  // Keyed by `${userId}:${planId}`.
  subscriptions: Map<string, Subscription>;
  // Keyed by id.
  subscriptionGrants: Map<string, SubscriptionGrant>;
  // Only what existsUserById reads. Tests that need a user to exist add it.
  users: Set<string>;
  subscriptionCheckoutAttempts: Map<string, SubscriptionCheckoutAttempt>;
  topUpCheckoutAttempts: Map<string, TopUpCheckoutAttempt>;
  topUpDuplicateRefundAttempts: Map<string, TopUpDuplicateRefundAttempt>;
  topUpCheckoutResolutions: Map<string, TopUpCheckoutResolution>;
  billingRefundAttempts: Map<string, BillingRefundAttempt>;
  files: Map<string, FileRecord>;
  storageUploads: Map<string, StorageUploadRecord>;
  storageFolders: Map<string, StorageFolderRecord>;
  // Keyed by `${userId}\0${name}`.
  settingsSyncDocuments: Map<string, SettingsSyncDocumentRecord>;
  // Keyed by `${userId}\0${fingerprint}`.
  remoteDevices: Map<string, RemoteDeviceRecord>;
};

type RemoteDeviceRecord = {
  userId: string;
  fingerprint: string;
  publicKey: string;
  role: string;
  name: string;
  customName: string | null;
  platform: string;
  version: string;
  createdAt: Date;
  lastSeenAt: Date;
};

type RemoteDeviceWhere = { userId?: string; fingerprint?: string | { in: string[] } };

function matchesRemoteDeviceWhere(row: RemoteDeviceRecord, where: RemoteDeviceWhere | undefined) {
  const fingerprint = where?.fingerprint;
  return (
    (where?.userId === undefined || row.userId === where.userId) &&
    (fingerprint === undefined ||
      (typeof fingerprint === "string"
        ? row.fingerprint === fingerprint
        : fingerprint.in.includes(row.fingerprint)))
  );
}

type SettingsSyncDocumentRecord = {
  userId: string;
  name: string;
  revision: number;
  content: string;
  size: number;
  deviceName: string | null;
  clientVersion: string | null;
  createdAt: Date;
  updatedAt: Date;
};

type SettingsSyncDocumentWhere = {
  userId?: string;
  name?: string | { startsWith: string };
  revision?: number;
  NOT?: SettingsSyncDocumentWhere;
};

function matchesSettingsSyncDocumentWhere(
  row: SettingsSyncDocumentRecord,
  where: SettingsSyncDocumentWhere | undefined,
): boolean {
  const name = where?.name;
  return (
    (where?.userId === undefined || row.userId === where.userId) &&
    (name === undefined ||
      (typeof name === "string" ? row.name === name : row.name.startsWith(name.startsWith))) &&
    (where?.revision === undefined || row.revision === where.revision) &&
    (where?.NOT === undefined || !matchesSettingsSyncDocumentWhere(row, where.NOT))
  );
}

type StorageFolderRecord = {
  id: string;
  name: string;
  userId: string;
  parentId: string | null;
  createdAt: Date;
};

// An upload that is still arriving, held while its parts are put in the bucket.
type StorageUploadRecord = {
  id: string;
  userId: string;
  objectKey: string;
  reservationKind?: "multipart" | "dedicated";
  uploadId: string | null;
  name: string;
  mimeType: string;
  size: bigint;
  partSize: number;
  createdAt: Date;
  completedFileId: string | null;
  abandonedAt: Date | null;
  lastActivityAt?: Date | null;
  startState: string;
  creationLeaseUntil: Date | null;
  creationLeaseToken: string | null;
  completionState?: string | { not?: string };
  completionLeaseUntil?: Date | null;
  completionLeaseToken?: string | null;
  completionAttempts: number;
  completionLastError: string | null;
  completionInterventionAt: Date | null;
  completionRetryNotBefore: Date | null;
  unknownProbeNotBefore: Date | null;
  unknownProbeLeaseToken: string | null;
  completionRevision: number;
  cleanupLeaseUntil: Date | null;
  cleanupLeaseToken: string | null;
};

type SubscriptionWhere = {
  userId?: string;
  status?: string | { notIn?: string[] };
  planId?: string;
  billingOfferId?: { not: null };
  currentPeriodEnd?: { gt?: Date };
  OR?: Array<{ cancelAt?: null | { gt?: Date } }>;
};

function matchesSubscriptionWhere(
  subscription: Subscription,
  where: SubscriptionWhere | undefined,
): boolean {
  return (
    (!where?.userId || subscription.userId === where.userId) &&
    (where?.status === undefined ||
      (typeof where.status === "string"
        ? subscription.status === where.status
        : !where.status.notIn?.includes(subscription.status))) &&
    (!where?.planId || subscription.planId === where.planId) &&
    (!where?.billingOfferId || subscription.billingOfferId !== null) &&
    (!where?.currentPeriodEnd?.gt ||
      (subscription.currentPeriodEnd !== null &&
        subscription.currentPeriodEnd.getTime() > where.currentPeriodEnd.gt.getTime())) &&
    (!where?.OR ||
      where.OR.some((clause) =>
        clause.cancelAt === null
          ? subscription.cancelAt === null
          : clause.cancelAt?.gt !== undefined
            ? subscription.cancelAt instanceof Date &&
              subscription.cancelAt.getTime() > clause.cancelAt.gt.getTime()
            : true,
      ))
  );
}

// Relation filter and nested select on a user's subscriptions, as the admin
// counts use them from a hold or deletion-intent row.
type UserSubscriptionsRelation = {
  user?: { subscriptions?: { some?: SubscriptionWhere } };
};
type UserSubscriptionsSelect = {
  user?: { select?: { subscriptions?: { where?: SubscriptionWhere } } };
};

type StorageUploadWhere = {
  id?: string;
  userId?: string;
  objectKey?: string;
  reservationKind?: "multipart" | "dedicated";
  uploadId?: string | null;
  name?: string;
  mimeType?: string;
  size?: bigint | { lte?: bigint; gt?: bigint };
  partSize?: number;
  completedFileId?: string | null | { not: null };
  abandonedAt?: Date | null | { not: null };
  lastActivityAt?: Date | null | { lt: Date };
  startState?: string;
  createdAt?: Date | { lt?: Date; gte?: Date };
  creationLeaseUntil?: Date | null | { lte: Date };
  creationLeaseToken?: string | null;
  completionState?: string | { in?: string[]; not?: string };
  completionLeaseUntil?: Date | null | { lte: Date };
  completionLeaseToken?: string | null;
  completionAttempts?: number;
  completionLastError?: string | null;
  completionRevision?: number;
  completionInterventionAt?: Date | null | { lte: Date };
  completionRetryNotBefore?: Date | null | { lte: Date };
  unknownProbeNotBefore?: Date | null | { lte: Date };
  unknownProbeLeaseToken?: string | null;
  cleanupLeaseUntil?: Date | null | { lte: Date };
  cleanupLeaseToken?: string | null;
  AND?: StorageUploadWhere[];
  NOT?: StorageUploadWhere;
  OR?: StorageUploadWhere[];
};

function matchesStorageUploadWhere(
  item: StorageUploadRecord,
  where: StorageUploadWhere | undefined,
): boolean {
  if (!where) return true;
  if (where.id !== undefined && item.id !== where.id) return false;
  if (where.userId !== undefined && item.userId !== where.userId) return false;
  if (where.objectKey !== undefined && item.objectKey !== where.objectKey) return false;
  if (
    where.reservationKind !== undefined &&
    (item.reservationKind ?? "multipart") !== where.reservationKind
  )
    return false;
  if (where.uploadId !== undefined && item.uploadId !== where.uploadId) return false;
  if (where.name !== undefined && item.name !== where.name) return false;
  if (where.mimeType !== undefined && item.mimeType !== where.mimeType) return false;
  if (where.size !== undefined) {
    if (typeof where.size === "bigint") {
      if (item.size !== where.size) return false;
    } else {
      if (where.size.lte !== undefined && item.size > where.size.lte) return false;
      if (where.size.gt !== undefined && item.size <= where.size.gt) return false;
    }
  }
  if (where.partSize !== undefined && item.partSize !== where.partSize) return false;
  if (where.startState !== undefined && item.startState !== where.startState) return false;
  if (where.createdAt instanceof Date) {
    if (item.createdAt.getTime() !== where.createdAt.getTime()) return false;
  } else if (where.createdAt) {
    if (where.createdAt.lt && item.createdAt.getTime() >= where.createdAt.lt.getTime())
      return false;
    if (where.createdAt.gte && item.createdAt.getTime() < where.createdAt.gte.getTime())
      return false;
  }
  if (
    where.creationLeaseToken !== undefined &&
    item.creationLeaseToken !== where.creationLeaseToken
  )
    return false;
  if (where.creationLeaseUntil !== undefined) {
    if (
      typeof where.creationLeaseUntil === "object" &&
      where.creationLeaseUntil !== null &&
      "lte" in where.creationLeaseUntil
    ) {
      if (
        item.creationLeaseUntil === null ||
        item.creationLeaseUntil > where.creationLeaseUntil.lte
      )
        return false;
    } else if (item.creationLeaseUntil?.getTime() !== where.creationLeaseUntil?.getTime())
      return false;
  }
  if (where.completionState !== undefined) {
    if (typeof where.completionState === "string") {
      if (item.completionState !== where.completionState) return false;
    } else {
      if (
        where.completionState.in &&
        !where.completionState.in.includes(String(item.completionState))
      )
        return false;
      if (
        where.completionState.not !== undefined &&
        item.completionState === where.completionState.not
      )
        return false;
    }
  }
  if (
    where.completionAttempts !== undefined &&
    item.completionAttempts !== where.completionAttempts
  )
    return false;
  if (
    where.completionLastError !== undefined &&
    item.completionLastError !== where.completionLastError
  )
    return false;
  if (
    where.completionLeaseToken !== undefined &&
    item.completionLeaseToken !== where.completionLeaseToken
  )
    return false;
  if (
    where.completionRevision !== undefined &&
    item.completionRevision !== where.completionRevision
  )
    return false;
  if (where.completionInterventionAt !== undefined) {
    if (
      typeof where.completionInterventionAt === "object" &&
      where.completionInterventionAt !== null &&
      "lte" in where.completionInterventionAt
    ) {
      if (
        item.completionInterventionAt === null ||
        item.completionInterventionAt > where.completionInterventionAt.lte
      )
        return false;
    } else if (
      item.completionInterventionAt?.getTime() !== where.completionInterventionAt?.getTime()
    )
      return false;
  }
  if (where.completionRetryNotBefore !== undefined) {
    if (
      typeof where.completionRetryNotBefore === "object" &&
      where.completionRetryNotBefore !== null &&
      "lte" in where.completionRetryNotBefore
    ) {
      if (
        item.completionRetryNotBefore === null ||
        item.completionRetryNotBefore > where.completionRetryNotBefore.lte
      )
        return false;
    } else if (
      item.completionRetryNotBefore?.getTime() !== where.completionRetryNotBefore?.getTime()
    ) {
      return false;
    }
  }
  if (
    where.unknownProbeLeaseToken !== undefined &&
    item.unknownProbeLeaseToken !== where.unknownProbeLeaseToken
  )
    return false;
  if (where.unknownProbeNotBefore !== undefined) {
    if (
      typeof where.unknownProbeNotBefore === "object" &&
      where.unknownProbeNotBefore !== null &&
      "lte" in where.unknownProbeNotBefore
    ) {
      if (
        item.unknownProbeNotBefore === null ||
        item.unknownProbeNotBefore > where.unknownProbeNotBefore.lte
      )
        return false;
    } else if (item.unknownProbeNotBefore?.getTime() !== where.unknownProbeNotBefore?.getTime())
      return false;
  }
  if (where.completionLeaseUntil !== undefined) {
    if (
      typeof where.completionLeaseUntil === "object" &&
      where.completionLeaseUntil !== null &&
      "lte" in where.completionLeaseUntil
    ) {
      if (
        item.completionLeaseUntil === null ||
        item.completionLeaseUntil > where.completionLeaseUntil.lte
      )
        return false;
    } else if (item.completionLeaseUntil?.getTime() !== where.completionLeaseUntil?.getTime()) {
      return false;
    }
  }
  if (where.cleanupLeaseToken !== undefined && item.cleanupLeaseToken !== where.cleanupLeaseToken)
    return false;
  if (where.cleanupLeaseUntil !== undefined) {
    if (
      typeof where.cleanupLeaseUntil === "object" &&
      where.cleanupLeaseUntil !== null &&
      "lte" in where.cleanupLeaseUntil
    ) {
      if (item.cleanupLeaseUntil === null || item.cleanupLeaseUntil > where.cleanupLeaseUntil.lte)
        return false;
    } else if (item.cleanupLeaseUntil?.getTime() !== where.cleanupLeaseUntil?.getTime())
      return false;
  }
  if (where.completedFileId === null && item.completedFileId !== null) {
    return false;
  }
  if (
    where.completedFileId &&
    typeof where.completedFileId === "object" &&
    "not" in where.completedFileId
  ) {
    if (where.completedFileId.not === null && item.completedFileId === null) return false;
  }
  if (where.abandonedAt === null && item.abandonedAt !== null) return false;
  if (where.abandonedAt instanceof Date) {
    if (item.abandonedAt?.getTime() !== where.abandonedAt.getTime()) return false;
  } else if (
    where.abandonedAt !== null &&
    typeof where.abandonedAt === "object" &&
    item.abandonedAt === null
  ) {
    return false;
  }
  if (where.lastActivityAt !== undefined) {
    const activity = item.lastActivityAt ?? null;
    if (where.lastActivityAt === null) {
      if (activity !== null) return false;
    } else if (where.lastActivityAt instanceof Date) {
      if (activity === null || activity.getTime() !== where.lastActivityAt.getTime()) return false;
    } else if (activity === null || activity.getTime() >= where.lastActivityAt.lt.getTime()) {
      return false;
    }
  }
  if (where.OR && !where.OR.some((candidate) => matchesStorageUploadWhere(item, candidate))) {
    return false;
  }
  if (where.AND && !where.AND.every((candidate) => matchesStorageUploadWhere(item, candidate))) {
    return false;
  }
  if (where.NOT && matchesStorageUploadWhere(item, where.NOT)) return false;
  return true;
}

type AggregateSpec = {
  _count?: { _all?: boolean };
  _sum?: Record<string, boolean>;
};

type GroupByArgs = AggregateSpec & {
  by: string[];
  orderBy?: { _sum?: Record<string, "asc" | "desc"> };
  take?: number;
};

function sumField(rows: Record<string, unknown>[], field: string): number {
  return rows.reduce((total, row) => total + Number(row[field] ?? 0), 0);
}

function aggregateRows(
  rows: Record<string, unknown>[],
  spec: AggregateSpec,
): { _count: { _all: number }; _sum: Record<string, number> } {
  return {
    _count: { _all: rows.length },
    _sum: Object.fromEntries(
      Object.keys(spec._sum ?? {}).map((field) => [field, sumField(rows, field)]),
    ),
  };
}

// groupBy over an already filtered row set. Prisma returns the grouped columns
// alongside the aggregates, which is what @beutl/db reads.
function groupRows(rows: Record<string, unknown>[], args: GroupByArgs): Record<string, unknown>[] {
  const groups = new Map<string, Record<string, unknown>[]>();
  for (const row of rows) {
    const id = JSON.stringify(args.by.map((field) => row[field]));
    const group = groups.get(id) ?? [];
    group.push(row);
    groups.set(id, group);
  }

  let grouped = [...groups.values()].map((groupedRows) => ({
    ...Object.fromEntries(args.by.map((field) => [field, groupedRows[0][field]])),
    ...aggregateRows(groupedRows, args),
  }));

  const sumOrder = args.orderBy?._sum;
  if (sumOrder) {
    const [field, direction] = Object.entries(sumOrder)[0];
    grouped = grouped.sort((left, right) => {
      const difference =
        Number((left._sum as Record<string, number>)[field] ?? 0) -
        Number((right._sum as Record<string, number>)[field] ?? 0);
      return direction === "desc" ? -difference : difference;
    });
  }
  return args.take === undefined ? grouped : grouped.slice(0, args.take);
}

function matchesCreatedAt(value: Date, filter: { gte?: Date; lt?: Date } | undefined): boolean {
  if (!filter) return true;
  if (filter.gte && value.getTime() < filter.gte.getTime()) return false;
  if (filter.lt && value.getTime() >= filter.lt.getTime()) return false;
  return true;
}

type CreditTransactionWhere = {
  kind?: string | { in?: readonly string[]; notIn?: readonly string[] };
  createdAt?: { gte?: Date; lt?: Date };
  aiJobId?: string | null;
  aiJob?: { is: { createdAt?: { gte?: Date; lt?: Date } } };
  OR?: CreditTransactionWhere[];
};

function matchesCreditTransactionWhere(
  transaction: CreditTransaction,
  where: CreditTransactionWhere | undefined,
  jobs: ReadonlyMap<string, AiJob>,
): boolean {
  if (!where) return true;
  if (
    where.OR &&
    !where.OR.some((clause) => matchesCreditTransactionWhere(transaction, clause, jobs))
  )
    return false;
  if (typeof where.kind === "string" && transaction.kind !== where.kind) return false;
  if (typeof where.kind === "object") {
    if (where.kind.in && !where.kind.in.includes(transaction.kind)) return false;
    if (where.kind.notIn?.includes(transaction.kind)) return false;
  }
  if (where.aiJobId !== undefined && transaction.aiJobId !== where.aiJobId) return false;
  if (where.aiJob) {
    const job = transaction.aiJobId === null ? undefined : jobs.get(transaction.aiJobId);
    if (!job || !matchesCreatedAt(job.createdAt, where.aiJob.is.createdAt)) return false;
  }
  return matchesCreatedAt(transaction.createdAt, where.createdAt);
}

type DateFilter = { gt?: Date; gte?: Date; lt?: Date; lte?: Date };

// NULL is outside every range, the way a SQL comparison against it is.
function matchesDateFilter(value: Date | null | undefined, filter: DateFilter): boolean {
  if (value === null || value === undefined) return false;
  const time = value.getTime();
  if (filter.gt && time <= filter.gt.getTime()) return false;
  if (filter.gte && time < filter.gte.getTime()) return false;
  if (filter.lt && time >= filter.lt.getTime()) return false;
  if (filter.lte && time > filter.lte.getTime()) return false;
  return true;
}

export function createInMemoryPrisma() {
  let transactionTail: Promise<void> = Promise.resolve();
  const state: InMemoryPrismaState = {
    storageRevisions: new Map(),
    gitRepositories: new Map(),
    gitLfsStorage: new Map(),
    billingOffers: new Map(),
    creditAccounts: new Map(),
    aiOperationModels: new Map(),
    creditTransactions: [],
    stripeCreditReversals: new Map(),
    aiJobs: new Map(),
    aiStorageCleanups: new Map(),
    storageMultipartCleanups: new Map(),
    aiSettings: new Map(),
    accountDeletionIntents: new Map(),
    aiRemoteJobCleanups: new Map(),
    subscriptions: new Map(),
    subscriptionGrants: new Map(),
    users: new Set(),
    subscriptionCheckoutAttempts: new Map(),
    topUpCheckoutAttempts: new Map(),
    topUpDuplicateRefundAttempts: new Map(),
    topUpCheckoutResolutions: new Map(),
    billingRefundAttempts: new Map(),
    files: new Map(),
    storageUploads: new Map(),
    storageFolders: new Map(),
    settingsSyncDocuments: new Map(),
    remoteDevices: new Map(),
  };
  const subscriptionsOf = (userId: string) =>
    [...state.subscriptions.values()].filter((row) => row.userId === userId);
  const userHasSubscription = (userId: string, where: UserSubscriptionsRelation | undefined) => {
    const some = where?.user?.subscriptions?.some;
    if (!some) return true;
    return subscriptionsOf(userId).some((row) => matchesSubscriptionWhere(row, some));
  };
  const selectUserSubscriptions = (userId: string, select: UserSubscriptionsSelect | undefined) => {
    if (!select?.user) return {};
    const where = select.user.select?.subscriptions?.where;
    return {
      user: {
        subscriptions: subscriptionsOf(userId)
          .filter((row) => matchesSubscriptionWhere(row, where))
          .map((row) => ({ ...row })),
      },
    };
  };

  const now = () => new Date();
  const reversalKey = (kind: string, id: string) => `${kind}:${id}`;
  type AiJobWhere = {
    id?: string | { lt: string };
    userId?: string;
    kind?: string;
    provider?: string;
    providerJobId?: string | null | { not: null };
    model?: { not: null };
    idempotencyKeyHash?: string | null;
    callbackNonceHash?: string | null;
    status?: string | { in?: string[]; notIn?: string[]; not?: string };
    createdAt?: Date | { lt: Date };
    updatedAt?: Date | { lte: Date };
    deletedAt?: null | { not: null };
    providerPollLeaseExpiresAt?: Date | null | { lte: Date };
    finalizationToken?: string | null;
    finalizationLeaseExpiresAt?: null | { lte: Date };
    resultFileId?: string | null | { not: null };
    usageSettledAt?: null | { not?: null; gte?: Date };
    providerCostUsdMicros?: null | { not: null };
    usageUnitUsdMicros?: null | { not: null };
    reservedUsageUnits?: { not: null };
    transactions?: {
      some?: { kind: string | { in: string[] } };
      none?: { kind: string | { in: string[] } };
    };
    OR?: AiJobWhere[];
    AND?: AiJobWhere[];
  };
  const matchesAiJobWhere = (job: AiJob, where: AiJobWhere): boolean => {
    const kindMatches = (actual: string, expected: string | { in: string[] }) =>
      typeof expected === "string" ? actual === expected : expected.in.includes(actual);
    const statusMatches =
      !where.status ||
      (typeof where.status === "string"
        ? job.status === where.status
        : (!where.status.in || where.status.in.includes(job.status)) &&
          (!where.status.notIn || !where.status.notIn.includes(job.status)) &&
          (!where.status.not || where.status.not !== job.status));
    const updatedAtMatches =
      !where.updatedAt ||
      (where.updatedAt instanceof Date
        ? job.updatedAt.getTime() === where.updatedAt.getTime()
        : job.updatedAt.getTime() <= where.updatedAt.lte.getTime());
    const deletedAtMatches =
      where.deletedAt === undefined ||
      (where.deletedAt === null ? job.deletedAt === null : job.deletedAt !== null);
    const leaseMatches =
      where.finalizationLeaseExpiresAt === undefined ||
      (where.finalizationLeaseExpiresAt === null
        ? job.finalizationLeaseExpiresAt === null
        : job.finalizationLeaseExpiresAt !== null &&
          job.finalizationLeaseExpiresAt.getTime() <=
            where.finalizationLeaseExpiresAt.lte.getTime());
    const providerPollLeaseMatches =
      where.providerPollLeaseExpiresAt === undefined ||
      (where.providerPollLeaseExpiresAt === null
        ? job.providerPollLeaseExpiresAt === null
        : where.providerPollLeaseExpiresAt instanceof Date
          ? job.providerPollLeaseExpiresAt?.getTime() === where.providerPollLeaseExpiresAt.getTime()
          : job.providerPollLeaseExpiresAt !== null &&
            job.providerPollLeaseExpiresAt.getTime() <=
              where.providerPollLeaseExpiresAt.lte.getTime());
    return (
      (!where.id || (typeof where.id === "string" ? job.id === where.id : job.id < where.id.lt)) &&
      (where.createdAt === undefined ||
        (where.createdAt instanceof Date
          ? job.createdAt.getTime() === where.createdAt.getTime()
          : job.createdAt.getTime() < where.createdAt.lt.getTime())) &&
      (!where.userId || job.userId === where.userId) &&
      (!where.kind || job.kind === where.kind) &&
      (!where.provider || job.provider === where.provider) &&
      (where.providerJobId === undefined ||
        (where.providerJobId !== null && typeof where.providerJobId === "object"
          ? job.providerJobId !== null
          : job.providerJobId === where.providerJobId)) &&
      (!where.model || job.model !== null) &&
      (where.usageSettledAt === undefined ||
        (where.usageSettledAt === null
          ? job.usageSettledAt === null
          : job.usageSettledAt !== null &&
            (!where.usageSettledAt.gte ||
              job.usageSettledAt.getTime() >= where.usageSettledAt.gte.getTime()))) &&
      (where.providerCostUsdMicros === undefined ||
        (where.providerCostUsdMicros === null
          ? job.providerCostUsdMicros === null
          : job.providerCostUsdMicros !== null)) &&
      (where.usageUnitUsdMicros === undefined ||
        (where.usageUnitUsdMicros === null
          ? job.usageUnitUsdMicros === null
          : job.usageUnitUsdMicros !== null)) &&
      (!where.reservedUsageUnits || job.reservedUsageUnits !== null) &&
      (!where.transactions?.some ||
        state.creditTransactions.some(
          (row) => row.aiJobId === job.id && kindMatches(row.kind, where.transactions!.some!.kind),
        )) &&
      (!where.transactions?.none ||
        !state.creditTransactions.some(
          (row) => row.aiJobId === job.id && kindMatches(row.kind, where.transactions!.none!.kind),
        )) &&
      statusMatches &&
      updatedAtMatches &&
      deletedAtMatches &&
      (where.finalizationToken === undefined ||
        job.finalizationToken === where.finalizationToken) &&
      (where.idempotencyKeyHash === undefined ||
        job.idempotencyKeyHash === where.idempotencyKeyHash) &&
      (where.callbackNonceHash === undefined ||
        job.callbackNonceHash === where.callbackNonceHash) &&
      (where.resultFileId === undefined ||
        (typeof where.resultFileId === "object"
          ? job.resultFileId !== null
          : job.resultFileId === where.resultFileId)) &&
      providerPollLeaseMatches &&
      leaseMatches &&
      (!where.AND || where.AND.every((condition) => matchesAiJobWhere(job, condition))) &&
      (!where.OR || where.OR.some((condition) => matchesAiJobWhere(job, condition)))
    );
  };
  type TopUpCheckoutAttemptWhere = {
    id?: string;
    ownerUserId?: string;
    stripeCustomerId?: string;
    billingOfferId?: string;
    activeOwnerKey?: string | null;
    checkoutKey?: string;
    status?: string | { in?: string[]; notIn?: string[]; not?: string };
    stripeCheckoutSessionId?: string | null;
    stripePaymentIntentId?: string | null;
    refundId?: string | null;
    refundLeaseToken?: string | null;
    refundNotBefore?: null | { lte: Date };
    refundLeaseExpiresAt?: null | { lte: Date };
    refundInterventionAt?: null;
    accountDeletionAt?: null | { not: null };
    recoveryLeaseToken?: string | null;
    recoveryLeaseExpiresAt?: null | { lte: Date };
    recoveryNotBefore?: null | { lte: Date };
    recoveryInterventionAt?: null | Date | { not: null };
    createLeaseToken?: string | null;
    createLeaseExpiresAt?: null | { lte: Date };
    updatedAt?: Date;
    OR?: TopUpCheckoutAttemptWhere[];
    AND?: TopUpCheckoutAttemptWhere[];
  };
  const matchesTopUpCheckoutAttemptWhere = (
    attempt: TopUpCheckoutAttempt,
    where: TopUpCheckoutAttemptWhere,
  ): boolean => {
    const statusMatches =
      where.status === undefined ||
      (typeof where.status === "string"
        ? attempt.status === where.status
        : (!where.status.in || where.status.in.includes(attempt.status)) &&
          (!where.status.notIn || !where.status.notIn.includes(attempt.status)) &&
          (!where.status.not || attempt.status !== where.status.not));
    const notBeforeMatches =
      where.refundNotBefore === undefined ||
      (where.refundNotBefore === null
        ? attempt.refundNotBefore === null
        : attempt.refundNotBefore !== null &&
          attempt.refundNotBefore.getTime() <= where.refundNotBefore.lte.getTime());
    const leaseExpiresAtMatches =
      where.refundLeaseExpiresAt === undefined ||
      (where.refundLeaseExpiresAt === null
        ? attempt.refundLeaseExpiresAt === null
        : attempt.refundLeaseExpiresAt !== null &&
          attempt.refundLeaseExpiresAt.getTime() <= where.refundLeaseExpiresAt.lte.getTime());
    const deletionMatches =
      where.accountDeletionAt === undefined ||
      (where.accountDeletionAt === null
        ? attempt.accountDeletionAt === null
        : attempt.accountDeletionAt !== null);
    const recoveryLeaseExpiresAtMatches =
      where.recoveryLeaseExpiresAt === undefined ||
      (where.recoveryLeaseExpiresAt === null
        ? attempt.recoveryLeaseExpiresAt === null
        : attempt.recoveryLeaseExpiresAt !== null &&
          attempt.recoveryLeaseExpiresAt.getTime() <= where.recoveryLeaseExpiresAt.lte.getTime());
    const recoveryNotBeforeMatches =
      where.recoveryNotBefore === undefined ||
      (where.recoveryNotBefore === null
        ? attempt.recoveryNotBefore === null
        : attempt.recoveryNotBefore !== null &&
          attempt.recoveryNotBefore.getTime() <= where.recoveryNotBefore.lte.getTime());
    const createLeaseExpiresAtMatches =
      where.createLeaseExpiresAt === undefined ||
      (where.createLeaseExpiresAt === null
        ? (attempt.createLeaseExpiresAt ?? null) === null
        : attempt.createLeaseExpiresAt !== null &&
          attempt.createLeaseExpiresAt !== undefined &&
          attempt.createLeaseExpiresAt.getTime() <= where.createLeaseExpiresAt.lte.getTime());
    return (
      (where.id === undefined || attempt.id === where.id) &&
      (where.ownerUserId === undefined || attempt.ownerUserId === where.ownerUserId) &&
      (where.stripeCustomerId === undefined ||
        attempt.stripeCustomerId === where.stripeCustomerId) &&
      (where.billingOfferId === undefined || attempt.billingOfferId === where.billingOfferId) &&
      (where.activeOwnerKey === undefined ||
        (attempt.activeOwnerKey ?? null) === where.activeOwnerKey) &&
      (where.checkoutKey === undefined || attempt.checkoutKey === where.checkoutKey) &&
      statusMatches &&
      (where.stripeCheckoutSessionId === undefined ||
        attempt.stripeCheckoutSessionId === where.stripeCheckoutSessionId) &&
      (where.stripePaymentIntentId === undefined ||
        attempt.stripePaymentIntentId === where.stripePaymentIntentId) &&
      (where.refundId === undefined || attempt.refundId === where.refundId) &&
      (where.refundLeaseToken === undefined ||
        attempt.refundLeaseToken === where.refundLeaseToken) &&
      notBeforeMatches &&
      leaseExpiresAtMatches &&
      (where.refundInterventionAt === undefined ||
        (where.refundInterventionAt === null
          ? attempt.refundInterventionAt === null
          : attempt.refundInterventionAt !== null)) &&
      deletionMatches &&
      (where.recoveryLeaseToken === undefined ||
        attempt.recoveryLeaseToken === where.recoveryLeaseToken) &&
      recoveryLeaseExpiresAtMatches &&
      recoveryNotBeforeMatches &&
      (where.createLeaseToken === undefined ||
        (attempt.createLeaseToken ?? null) === where.createLeaseToken) &&
      createLeaseExpiresAtMatches &&
      (where.recoveryInterventionAt === undefined ||
        (where.recoveryInterventionAt === null
          ? attempt.recoveryInterventionAt === null
          : where.recoveryInterventionAt instanceof Date
            ? attempt.recoveryInterventionAt?.getTime() === where.recoveryInterventionAt.getTime()
            : attempt.recoveryInterventionAt !== null &&
              attempt.recoveryInterventionAt !== undefined)) &&
      (where.updatedAt === undefined ||
        attempt.updatedAt.getTime() === where.updatedAt.getTime()) &&
      (!where.AND ||
        where.AND.every((condition) => matchesTopUpCheckoutAttemptWhere(attempt, condition))) &&
      (!where.OR ||
        where.OR.some((condition) => matchesTopUpCheckoutAttemptWhere(attempt, condition)))
    );
  };
  type BillingRefundAttemptWhere = {
    id?: string;
    sourceKey?: string;
    stripePaymentIntentId?: string | null;
    status?: string | { in?: string[] };
    leaseToken?: string | null;
    notBefore?: null | { lte: Date };
    leaseExpiresAt?: null | { lte: Date };
    interventionAt?: null;
    updatedAt?: Date;
    OR?: BillingRefundAttemptWhere[];
    AND?: BillingRefundAttemptWhere[];
  };
  const matchesBillingRefundAttemptWhere = (
    attempt: BillingRefundAttempt,
    where: BillingRefundAttemptWhere,
  ): boolean => {
    const statusMatches =
      where.status === undefined ||
      (typeof where.status === "string"
        ? attempt.status === where.status
        : !where.status.in || where.status.in.includes(attempt.status));
    const notBeforeMatches =
      where.notBefore === undefined ||
      (where.notBefore === null
        ? attempt.notBefore === null
        : attempt.notBefore !== null &&
          attempt.notBefore.getTime() <= where.notBefore.lte.getTime());
    const leaseExpiresAtMatches =
      where.leaseExpiresAt === undefined ||
      (where.leaseExpiresAt === null
        ? attempt.leaseExpiresAt === null
        : attempt.leaseExpiresAt !== null &&
          attempt.leaseExpiresAt.getTime() <= where.leaseExpiresAt.lte.getTime());
    return (
      (where.id === undefined || attempt.id === where.id) &&
      (where.sourceKey === undefined || attempt.sourceKey === where.sourceKey) &&
      (where.stripePaymentIntentId === undefined ||
        attempt.stripePaymentIntentId === where.stripePaymentIntentId) &&
      statusMatches &&
      (where.leaseToken === undefined || attempt.leaseToken === where.leaseToken) &&
      notBeforeMatches &&
      leaseExpiresAtMatches &&
      (where.interventionAt === undefined || attempt.interventionAt === null) &&
      (where.updatedAt === undefined ||
        attempt.updatedAt.getTime() === where.updatedAt.getTime()) &&
      (!where.AND || where.AND.every((item) => matchesBillingRefundAttemptWhere(attempt, item))) &&
      (!where.OR || where.OR.some((item) => matchesBillingRefundAttemptWhere(attempt, item)))
    );
  };
  const subscriptionKey = (userId: string, planId: string) => `${userId}:${planId}`;
  const aiJobResultForFile = (fileId: string) =>
    [...state.aiJobs.values()].find((job) => job.resultFileId === fileId);
  const matchesFolder = (folder: StorageFolderRecord, where?: Record<string, unknown>): boolean => {
    if (!where) return true;
    return Object.entries(where).every(([key, value]) => {
      if (key === "OR")
        return (value as Record<string, unknown>[]).some((item) => matchesFolder(folder, item));
      const actual = (folder as unknown as Record<string, unknown>)[key];
      if (value && typeof value === "object") {
        if ("in" in value) return (value.in as unknown[]).includes(actual);
        if ("gt" in value) return compareStrings(String(actual), String(value.gt)) > 0;
      }
      return actual === value;
    });
  };
  const matchesFileWhere = (file: FileRecord, where: FileWhere | undefined): boolean => {
    if (!where) return true;
    if (where.id !== undefined) {
      if (typeof where.id === "string") {
        if (file.id !== where.id) return false;
      } else if (
        (where.id.in && !where.id.in.includes(file.id)) ||
        (where.id.gt !== undefined && compareStrings(file.id, where.id.gt) <= 0)
      )
        return false;
    }
    if (where.userId !== undefined && file.userId !== where.userId) return false;
    if (where.aiJobResult === null && aiJobResultForFile(file.id)) return false;
    if (where.folderId !== undefined) {
      const folderId = file.folderId ?? null;
      if (where.folderId === null) {
        if (folderId !== null) return false;
      } else if (typeof where.folderId === "string") {
        if (folderId !== where.folderId) return false;
      } else if (folderId === null || !where.folderId.in.includes(folderId)) return false;
    }
    if (where.name !== undefined) {
      if (typeof where.name === "string") {
        if (file.name !== where.name) return false;
      } else {
        const fold = (value: string) =>
          where.name && typeof where.name === "object" && where.name.mode === "insensitive"
            ? value.toLowerCase()
            : value;
        const haystack = fold(file.name);
        if (where.name.gt !== undefined && compareStrings(file.name, where.name.gt) <= 0)
          return false;
        if (where.name.contains !== undefined && !haystack.includes(fold(where.name.contains)))
          return false;
        if (
          where.name.startsWith !== undefined &&
          !haystack.startsWith(fold(where.name.startsWith))
        )
          return false;
        if (where.name.endsWith !== undefined && !haystack.endsWith(fold(where.name.endsWith)))
          return false;
      }
    }
    if (where.mimeType !== undefined) {
      const fold = (value: string) =>
        where.mimeType?.mode === "insensitive" ? value.toLowerCase() : value;
      const type = fold(file.mimeType);
      if (where.mimeType.equals !== undefined && type !== fold(where.mimeType.equals)) return false;
      if (
        where.mimeType.startsWith !== undefined &&
        !type.startsWith(fold(where.mimeType.startsWith))
      )
        return false;
      if (where.mimeType.in !== undefined && !where.mimeType.in.map(fold).includes(type))
        return false;
    }
    if (
      where.visibility !== undefined &&
      (typeof where.visibility === "string"
        ? file.visibility !== where.visibility
        : file.visibility === where.visibility.not)
    )
      return false;
    for (const relation of ["Package", "Profile", "PackageScreenshot", "Release"] as const) {
      if (
        (where as Record<string, unknown>)[relation] &&
        !(file as unknown as Record<string, unknown[]>)[relation]?.length
      )
        return false;
    }
    if (where.OR && !where.OR.some((clause) => matchesFileWhere(file, clause))) return false;
    if (where.NOT !== undefined) {
      const clauses = Array.isArray(where.NOT) ? where.NOT : [where.NOT];
      if (clauses.some((clause) => matchesFileWhere(file, clause))) return false;
    }
    return true;
  };
  const projectSelectedFields = (
    record: Record<string, unknown>,
    selection: unknown,
  ): Record<string, unknown> => {
    if (
      typeof selection !== "object" ||
      selection === null ||
      !("select" in selection) ||
      typeof selection.select !== "object" ||
      selection.select === null
    ) {
      return { ...record };
    }
    return Object.fromEntries(
      Object.entries(selection.select as Record<string, unknown>)
        .filter(([, selected]) => selected === true)
        .map(([key]) => [key, record[key]]),
    );
  };
  const aiJobWithResultFile = (
    job: AiJob,
    include?: { resultFile?: unknown },
    select?: Record<string, unknown>,
  ): Record<string, unknown> => {
    const selectedJob = select
      ? Object.fromEntries(
          Object.entries(select)
            .filter(([key, selected]) => key !== "resultFile" && selected === true)
            .map(([key]) => [key, job[key as keyof AiJob]]),
        )
      : { ...job };
    const resultFileSelection = include?.resultFile ?? select?.resultFile;
    if (resultFileSelection !== undefined) {
      const resultFile = job.resultFileId ? (state.files.get(job.resultFileId) ?? null) : null;
      selectedJob.resultFile = resultFile
        ? projectSelectedFields(
            resultFile as unknown as Record<string, unknown>,
            resultFileSelection,
          )
        : null;
    }
    if (select?.transactions) {
      const transactionSelection = select.transactions as {
        where?: { kind?: { in?: string[] } };
      };
      selectedJob.transactions = state.creditTransactions
        .filter(
          (row) =>
            row.aiJobId === job.id &&
            (!transactionSelection.where?.kind?.in ||
              transactionSelection.where.kind.in.includes(row.kind)),
        )
        .map((row) => ({ kind: row.kind }));
    }
    return selectedJob;
  };

  // Snapshot state for $transaction rollback so contract tests reproduce the
  // discard-on-failure behavior of the real database.
  const snapshot = () => ({
    storageRevisions: new Map(state.storageRevisions),
    gitRepositories: new Map([...state.gitRepositories].map(([key, value]) => [key, { ...value }])),
    gitLfsStorage: new Map([...state.gitLfsStorage].map(([key, value]) => [key, { ...value }])),
    // Every table the state carries, so a rolled-back transaction leaves none
    // of them holding what the aborted callback wrote. An omission here is
    // invisible until a test asserts that a failure changed nothing.
    billingOffers: new Map([...state.billingOffers].map(([k, v]) => [k, { ...v }])),
    creditAccounts: new Map([...state.creditAccounts].map(([k, v]) => [k, { ...v }])),
    creditTransactions: state.creditTransactions.map((t) => ({ ...t })),
    stripeCreditReversals: new Map([...state.stripeCreditReversals].map(([k, v]) => [k, { ...v }])),
    aiJobs: new Map([...state.aiJobs].map(([k, v]) => [k, { ...v }])),
    aiStorageCleanups: new Map([...state.aiStorageCleanups].map(([k, v]) => [k, { ...v }])),
    storageMultipartCleanups: new Map(
      [...state.storageMultipartCleanups].map(([k, v]) => [k, { ...v }]),
    ),
    aiSettings: new Map([...state.aiSettings].map(([k, v]) => [k, { ...v }])),
    aiOperationModels: new Map([...state.aiOperationModels].map(([k, v]) => [k, { ...v }])),
    accountDeletionIntents: new Map(
      [...state.accountDeletionIntents].map(([k, v]) => [k, { ...v }]),
    ),
    aiRemoteJobCleanups: new Map([...state.aiRemoteJobCleanups].map(([k, v]) => [k, { ...v }])),
    subscriptions: new Map([...state.subscriptions].map(([k, v]) => [k, { ...v }])),
    subscriptionGrants: new Map([...state.subscriptionGrants].map(([k, v]) => [k, { ...v }])),
    users: new Set(state.users),
    subscriptionCheckoutAttempts: new Map(
      [...state.subscriptionCheckoutAttempts].map(([k, v]) => [k, { ...v }]),
    ),
    topUpCheckoutAttempts: new Map([...state.topUpCheckoutAttempts].map(([k, v]) => [k, { ...v }])),
    topUpDuplicateRefundAttempts: new Map(
      [...state.topUpDuplicateRefundAttempts].map(([k, v]) => [k, { ...v }]),
    ),
    topUpCheckoutResolutions: new Map(
      [...state.topUpCheckoutResolutions].map(([k, v]) => [k, { ...v }]),
    ),
    billingRefundAttempts: new Map([...state.billingRefundAttempts].map(([k, v]) => [k, { ...v }])),
    files: new Map([...state.files].map(([k, v]) => [k, { ...v }])),
    storageUploads: new Map([...state.storageUploads].map(([k, v]) => [k, { ...v }])),
    storageFolders: new Map([...state.storageFolders].map(([k, v]) => [k, { ...v }])),
    settingsSyncDocuments: new Map([...state.settingsSyncDocuments].map(([k, v]) => [k, { ...v }])),
    remoteDevices: new Map([...state.remoteDevices].map(([k, v]) => [k, { ...v }])),
  });

  const restore = (s: ReturnType<typeof snapshot>) => {
    Object.assign(state, s);
  };

  const prisma = {
    user: {
      findFirst: async ({ where }: { where: { id: string } }) =>
        state.users.has(where.id) ? { id: where.id } : null,
      update: async ({ where }: { where: { id: string } }) => {
        const storageRevision = (state.storageRevisions.get(where.id) ?? 0) + 1;
        state.storageRevisions.set(where.id, storageRevision);
        return { id: where.id, storageRevision };
      },
    },
    gitRepository: {
      count: async ({ where }: { where: { ownerId: string; deletedAt: null } }) =>
        [...state.gitRepositories.values()].filter(
          (row) => row.ownerId === where.ownerId && row.deletedAt === null,
        ).length,
      aggregate: async ({ where }: { where: { ownerId: string } }) => ({
        _sum: {
          historyBytes: [...state.gitRepositories.values()]
            .filter((row) => row.ownerId === where.ownerId)
            .reduce((sum, row) => sum + row.historyBytes, BigInt(0)),
          historyReservedBytes: [...state.gitRepositories.values()]
            .filter((row) => row.ownerId === where.ownerId)
            .reduce((sum, row) => sum + row.historyReservedBytes, BigInt(0)),
        },
      }),
      findMany: async ({
        where,
      }: {
        where: { ownerId: string; deletedAt: null; id?: { in: string[] } };
        select: { id: true; historyBytes: true };
      }) =>
        [...state.gitRepositories]
          .filter(
            ([id, row]) =>
              row.ownerId === where.ownerId &&
              row.deletedAt === null &&
              (!where.id || where.id.in.includes(id)),
          )
          .map(([id, row]) => ({ id, historyBytes: row.historyBytes })),
    },
    gitLfsStorage: {
      aggregate: async ({ where }: { where: { ownerId: string; verified: boolean } }) => ({
        _sum: {
          size: [...state.gitLfsStorage.values()]
            .filter((row) => row.ownerId === where.ownerId && row.verified === where.verified)
            .reduce((sum, row) => sum + row.size, BigInt(0)),
        },
      }),
      // Rows are keyed `repoId:oid`; only the grouping @beutl/db uses is modelled.
      groupBy: async ({
        by,
        where,
      }: {
        by: ["repoId"];
        where: { ownerId: string; verified: boolean; repoId?: { in: string[] } };
        _sum: { size: true };
      }) => {
        if (by.length !== 1 || by[0] !== "repoId")
          throw new Error("in-memory gitLfsStorage.groupBy models only by repoId");
        const sums = new Map<string, bigint>();
        for (const [key, row] of state.gitLfsStorage) {
          const repoId = key.slice(0, key.indexOf(":"));
          if (row.ownerId !== where.ownerId || row.verified !== where.verified) continue;
          if (where.repoId && !where.repoId.in.includes(repoId)) continue;
          sums.set(repoId, (sums.get(repoId) ?? BigInt(0)) + row.size);
        }
        return [...sums].map(([repoId, size]) => ({ repoId, _sum: { size } }));
      },
    },
    $queryRaw: async (query: TemplateStringsArray, ...values: unknown[]) => {
      const sql = query.join("?");
      const sumAccountReserved = (ownerId: string): bigint => {
        const files = [...state.files.values()]
          .filter((file) => file.userId === ownerId && !aiJobResultForFile(file.id))
          .reduce((sum, file) => sum + BigInt(file.size), BigInt(0));
        const uploads = [...state.storageUploads.values()]
          .filter((upload) => upload.userId === ownerId && upload.completedFileId === null)
          .reduce((sum, upload) => sum + BigInt(upload.size), BigInt(0));
        const lfs = [...state.gitLfsStorage.values()]
          .filter((row) => row.ownerId === ownerId)
          .reduce((sum, row) => sum + row.size, BigInt(0));
        const history = [...state.gitRepositories.values()]
          .filter((row) => row.ownerId === ownerId)
          .reduce((sum, row) => sum + row.historyBytes + row.historyReservedBytes, BigInt(0));
        return files + uploads + lfs + history;
      };
      if (sql.includes('FROM "GitLfsStorage" AS "r"')) {
        const [repoId, oid] = values as [string, string];
        const row = state.gitLfsStorage.get(`${repoId}:${oid}`);
        if (!row) return [];
        const repo = state.gitRepositories.get(repoId);
        const repoActive = Boolean(repo && repo.ownerId === row.ownerId && repo.deletedAt === null);
        return [
          {
            ownerId: row.ownerId,
            verified: row.verified,
            repoActive,
            used: row.verified ? BigInt(0) : sumAccountReserved(row.ownerId),
          },
        ];
      }
      if (sql.includes('"historyBytes" + "historyReservedBytes"')) {
        const [ownerId] = values as [string];
        return [{ total: sumAccountReserved(ownerId) }];
      }
      if (sql.includes('SUM(COALESCE("reservedUsageUnits", "usageUnits"))')) {
        const [since, limit] = values as [Date, number | undefined];
        const key = sql.includes('GROUP BY "kind"') ? "kind" : "userId";
        const groups = new Map<string, { jobCount: bigint; reservedUnits: number }>();
        for (const job of state.aiJobs.values()) {
          if (job.createdAt < since) continue;
          const group = groups.get(job[key]) ?? { jobCount: BigInt(0), reservedUnits: 0 };
          group.jobCount += BigInt(1);
          group.reservedUnits += job.reservedUsageUnits ?? job.usageUnits;
          groups.set(job[key], group);
        }
        const ordered = [...groups].sort(
          ([leftKey, left], [rightKey, right]) =>
            right.reservedUnits - left.reservedUnits || compareStrings(leftKey, rightKey),
        );
        return ordered.slice(0, limit).map(([value, totals]) => ({ [key]: value, ...totals }));
      }
      if (query.join("?").includes('WITH RECURSIVE "storage_folder_descendants"')) {
        const [folderId, userId, descendantUserId, fileUserId] = values;
        if (userId !== descendantUserId || userId !== fileUserId)
          throw new Error("Descendant queries must retain the owner");
        const ids = new Set<string>();
        const pending = [folderId as string];
        while (pending.length) {
          const id = pending.pop()!;
          if (ids.has(id) || state.storageFolders.get(id)?.userId !== userId) continue;
          ids.add(id);
          for (const child of state.storageFolders.values())
            if (child.parentId === id && child.userId === userId) pending.push(child.id);
        }
        const files = [...state.files.values()].filter(
          (file) =>
            file.userId === userId &&
            file.folderId != null &&
            ids.has(file.folderId) &&
            !aiJobResultForFile(file.id),
        );
        return [{ folderCount: BigInt(ids.size), fileCount: BigInt(files.length) }];
      }
      if (!query.join("?").includes('WITH RECURSIVE "storage_folder_path"')) {
        throw new Error("Unsupported in-memory raw query");
      }
      const [folderId, userId, ancestorUserId] = values;
      if (userId !== ancestorUserId) throw new Error("Ancestor queries must retain the owner");
      const folders = [];
      const visited = new Set<string>();
      let id = folderId as string | null;
      while (id !== null && !visited.has(id)) {
        visited.add(id);
        const folder = state.storageFolders.get(id);
        if (!folder || folder.userId !== userId) break;
        const { name, parentId, createdAt, updatedAt } = folder;
        folders.push({ id, name, parentId, createdAt, updatedAt });
        id = parentId;
      }
      return folders;
    },
    accountDeletionIntent: {
      findFirst: async ({ where }: { where: { userId?: string; expiresAt?: { gt: Date } } }) => {
        const intent = [...state.accountDeletionIntents.values()].find(
          (item) =>
            (!where.userId || item.userId === where.userId) &&
            (!where.expiresAt || item.expiresAt.getTime() > where.expiresAt.gt.getTime()),
        );
        return intent ? { ...intent } : null;
      },
      findMany: async ({
        where,
        select,
      }: {
        where?: {
          userId?: { in: string[] };
          expiresAt?: { gt: Date };
        } & UserSubscriptionsRelation;
        select?: { userId?: boolean } & UserSubscriptionsSelect;
      } = {}) =>
        [...state.accountDeletionIntents.values()]
          .filter(
            (item) =>
              (!where?.userId || where.userId.in.includes(item.userId)) &&
              (!where?.expiresAt || item.expiresAt.getTime() > where.expiresAt.gt.getTime()) &&
              userHasSubscription(item.userId, where),
          )
          .map((item) => ({ ...item, ...selectUserSubscriptions(item.userId, select) })),
    },
    creditAccount: {
      upsert: async ({
        where,
        create,
        update,
      }: {
        where: { userId: string };
        create: {
          userId: string;
          usagePeriodStart?: Date | null;
          usagePeriodEnd?: Date | null;
        };
        update: Partial<CreditAccount>;
      }) => {
        const existing = state.creditAccounts.get(where.userId);
        if (existing) {
          return { ...existing, ...update };
        }
        const account: CreditAccount = {
          userId: create.userId,
          monthlyUsageUsed: 0,
          usagePeriodStart: create.usagePeriodStart ?? null,
          usagePeriodEnd: create.usagePeriodEnd ?? null,
          purchasedCredits: 0,
          purchasedCreditDebt: 0,
          createdAt: now(),
          updatedAt: now(),
        };
        state.creditAccounts.set(account.userId, account);
        return { ...account };
      },
      update: async ({
        where,
        data,
      }: {
        where: { userId: string };
        data: Partial<
          Pick<
            CreditAccount,
            | "monthlyUsageUsed"
            | "usagePeriodStart"
            | "usagePeriodEnd"
            | "purchasedCredits"
            | "purchasedCreditDebt"
          >
        >;
      }) => {
        const existing = state.creditAccounts.get(where.userId);
        if (!existing) {
          throw new Error("CreditAccount not found");
        }
        const updated: CreditAccount = {
          ...existing,
          ...data,
          updatedAt: now(),
        };
        state.creditAccounts.set(where.userId, updated);
        return { ...updated };
      },
      findUnique: async ({ where }: { where: { userId: string } }) => {
        const account = state.creditAccounts.get(where.userId);
        return account ? { ...account } : null;
      },
      findMany: async ({
        take,
      }: {
        select?: Record<string, boolean>;
        orderBy?: { userId?: "asc" | "desc" };
        take?: number;
      } = {}) => {
        const rows = [...state.creditAccounts.values()].sort((left, right) =>
          left.userId < right.userId ? -1 : left.userId > right.userId ? 1 : 0,
        );
        return (take === undefined ? rows : rows.slice(0, take)).map((row) => ({
          ...row,
        }));
      },
      aggregate: async (spec: AggregateSpec & { where?: Record<string, unknown> }) => {
        const rows = [...state.creditAccounts.values()] as unknown as Record<string, unknown>[];
        const where = spec.where ?? {};
        // Dropping a filter this stub does not model would leave the aggregate
        // quietly answering a broader question than the caller asked, and the
        // test would pass on a total the database would never return.
        for (const key of Object.keys(where)) {
          if (key !== "usagePeriodEnd") {
            throw new Error(`in-memory creditAccount.aggregate does not model where.${key}`);
          }
        }
        const filtered = where.usagePeriodEnd
          ? rows.filter((row) =>
              matchesDateFilter(
                row.usagePeriodEnd as Date | null,
                where.usagePeriodEnd as DateFilter,
              ),
            )
          : rows;
        return aggregateRows(filtered, spec);
      },
    },
    creditTransaction: {
      create: async ({
        data,
      }: {
        data: {
          userId: string;
          creditAmount: number;
          debtAmount?: number;
          usageAmount?: number;
          usagePeriodStart?: Date | null;
          usagePeriodEnd?: Date | null;
          kind: string;
          aiJobId?: string;
          stripePaymentId?: string;
          stripePaymentAmount?: number;
          stripeCurrency?: string;
          stripeSourcePaymentId?: string;
          stripeReversalKind?: string;
          stripeReversalId?: string;
          stripeReversalRevision?: number;
          adminAdjustmentKey?: string;
          topUpCheckoutAttemptId?: string;
        };
      }) => {
        if (
          data.stripePaymentId &&
          state.creditTransactions.some((t) => t.stripePaymentId === data.stripePaymentId)
        ) {
          throw Object.assign(new Error("Unique constraint failed on stripePaymentId"), {
            code: "P2002",
          });
        }
        if (
          data.stripeReversalKind &&
          data.stripeReversalId &&
          data.stripeReversalRevision !== undefined &&
          state.creditTransactions.some(
            (transaction) =>
              transaction.stripeReversalKind === data.stripeReversalKind &&
              transaction.stripeReversalId === data.stripeReversalId &&
              transaction.stripeReversalRevision === data.stripeReversalRevision,
          )
        ) {
          throw Object.assign(new Error("Unique constraint failed on Stripe reversal revision"), {
            code: "P2002",
          });
        }
        if (
          data.aiJobId &&
          state.creditTransactions.some(
            (transaction) => transaction.aiJobId === data.aiJobId && transaction.kind === data.kind,
          )
        ) {
          throw Object.assign(new Error("Unique constraint failed on aiJobId and kind"), {
            code: "P2002",
          });
        }
        if (
          data.adminAdjustmentKey &&
          state.creditTransactions.some(
            (transaction) => transaction.adminAdjustmentKey === data.adminAdjustmentKey,
          )
        ) {
          throw Object.assign(new Error("Unique constraint failed on adminAdjustmentKey"), {
            code: "P2002",
          });
        }
        const transaction: CreditTransaction = {
          id: crypto.randomUUID(),
          userId: data.userId,
          creditAmount: data.creditAmount,
          debtAmount: data.debtAmount ?? 0,
          usageAmount: data.usageAmount ?? 0,
          usagePeriodStart: data.usagePeriodStart ?? null,
          usagePeriodEnd: data.usagePeriodEnd ?? null,
          kind: data.kind,
          aiJobId: data.aiJobId ?? null,
          stripePaymentId: data.stripePaymentId ?? null,
          stripePaymentAmount: data.stripePaymentAmount ?? null,
          stripeCurrency: data.stripeCurrency ?? null,
          stripeSourcePaymentId: data.stripeSourcePaymentId ?? null,
          stripeReversalKind: data.stripeReversalKind ?? null,
          stripeReversalId: data.stripeReversalId ?? null,
          stripeReversalRevision: data.stripeReversalRevision ?? null,
          adminAdjustmentKey: data.adminAdjustmentKey ?? null,
          topUpCheckoutAttemptId: data.topUpCheckoutAttemptId ?? null,
          createdAt: now(),
        };
        state.creditTransactions.push(transaction);
        return { ...transaction };
      },
      findMany: async ({
        where,
        orderBy,
      }: {
        where: {
          userId?: string;
          kind?: string;
          stripeSourcePaymentId?: string;
          stripePaymentId?: { not: null };
          createdAt?: { gte?: Date; lt?: Date };
        };
        orderBy?: { createdAt: "asc" | "desc" };
      }) => {
        const items = state.creditTransactions.filter(
          (transaction) =>
            (!where.userId || transaction.userId === where.userId) &&
            (!where.kind || transaction.kind === where.kind) &&
            matchesCreatedAt(transaction.createdAt, where.createdAt) &&
            (!where.stripePaymentId ||
              (transaction.stripePaymentId !== null &&
                transaction.stripePaymentId !== undefined)) &&
            (!where.stripeSourcePaymentId ||
              transaction.stripeSourcePaymentId === where.stripeSourcePaymentId),
        );
        if (orderBy?.createdAt === "desc") {
          items.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        }
        return items.map((t) => ({ ...t }));
      },
      groupBy: async ({
        where,
        ...args
      }: GroupByArgs & {
        where?: CreditTransactionWhere;
      }) => {
        const rows = state.creditTransactions.filter((transaction) =>
          matchesCreditTransactionWhere(transaction, where, state.aiJobs),
        );
        return groupRows(rows as unknown as Record<string, unknown>[], args);
      },
      findUnique: async ({
        where,
      }: {
        where:
          | { stripePaymentId: string }
          | { adminAdjustmentKey: string }
          | {
              stripeReversalKind_stripeReversalId_stripeReversalRevision: {
                stripeReversalKind: string;
                stripeReversalId: string;
                stripeReversalRevision: number;
              };
            };
      }) => {
        const item =
          "stripePaymentId" in where
            ? state.creditTransactions.find(
                (transaction) => transaction.stripePaymentId === where.stripePaymentId,
              )
            : "adminAdjustmentKey" in where
              ? state.creditTransactions.find(
                  (transaction) => transaction.adminAdjustmentKey === where.adminAdjustmentKey,
                )
              : state.creditTransactions.find(
                  (transaction) =>
                    transaction.stripeReversalKind ===
                      where.stripeReversalKind_stripeReversalId_stripeReversalRevision
                        .stripeReversalKind &&
                    transaction.stripeReversalId ===
                      where.stripeReversalKind_stripeReversalId_stripeReversalRevision
                        .stripeReversalId &&
                    transaction.stripeReversalRevision ===
                      where.stripeReversalKind_stripeReversalId_stripeReversalRevision
                        .stripeReversalRevision,
                );
        return item ? { ...item } : null;
      },
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: Partial<
          Pick<
            CreditTransaction,
            "stripePaymentAmount" | "stripeCurrency" | "stripeSourcePaymentId"
          >
        >;
      }) => {
        const index = state.creditTransactions.findIndex(
          (transaction) => transaction.id === where.id,
        );
        if (index < 0) {
          throw new Error("CreditTransaction not found");
        }
        const updated = { ...state.creditTransactions[index], ...data };
        state.creditTransactions[index] = updated;
        return { ...updated };
      },
      findFirst: async ({
        where,
      }: {
        where: {
          userId?: string;
          aiJobId?: string;
          kind?: string;
          topUpCheckoutAttemptId?: string;
          stripePaymentId?: string;
          usageAmount?: { lt: number };
          createdAt?: { gte?: Date; lt?: Date };
        };
      }) => {
        const item = state.creditTransactions.find(
          (transaction) =>
            (!where.userId || transaction.userId === where.userId) &&
            (!where.aiJobId || transaction.aiJobId === where.aiJobId) &&
            (!where.kind || transaction.kind === where.kind) &&
            (!where.usageAmount || transaction.usageAmount < where.usageAmount.lt) &&
            matchesCreatedAt(transaction.createdAt, where.createdAt) &&
            (!where.topUpCheckoutAttemptId ||
              transaction.topUpCheckoutAttemptId === where.topUpCheckoutAttemptId) &&
            (!where.stripePaymentId || transaction.stripePaymentId === where.stripePaymentId),
        );
        return item ? { ...item } : null;
      },
    },
    stripeCreditReversal: {
      findUnique: async ({
        where,
      }: {
        where: {
          stripeReversalKind_stripeReversalId: {
            stripeReversalKind: string;
            stripeReversalId: string;
          };
        };
      }) => {
        const key = reversalKey(
          where.stripeReversalKind_stripeReversalId.stripeReversalKind,
          where.stripeReversalKind_stripeReversalId.stripeReversalId,
        );
        const reversal = state.stripeCreditReversals.get(key);
        return reversal ? { ...reversal } : null;
      },
      findMany: async ({ where }: { where: { stripePaymentId: string } }) =>
        [...state.stripeCreditReversals.values()]
          .filter((reversal) => reversal.stripePaymentId === where.stripePaymentId)
          .map((reversal) => ({ ...reversal })),
      create: async ({
        data,
      }: {
        data: {
          stripePaymentId: string;
          stripeReversalKind: string;
          stripeReversalId: string;
          stripeAmount: number;
          stripeCurrency: string;
          status: string;
          active: boolean;
          progressionRank?: number;
          stripeEventId?: string;
          stripeEventCreatedAt?: Date;
        };
      }) => {
        const key = reversalKey(data.stripeReversalKind, data.stripeReversalId);
        if (state.stripeCreditReversals.has(key)) {
          throw Object.assign(new Error("Unique constraint failed on Stripe reversal"), {
            code: "P2002",
          });
        }
        const timestamp = now();
        const reversal: StripeCreditReversal = {
          id: crypto.randomUUID(),
          ...data,
          progressionRank: data.progressionRank ?? 0,
          stripeEventId: data.stripeEventId ?? null,
          stripeEventCreatedAt: data.stripeEventCreatedAt ?? null,
          revision: 1,
          createdAt: timestamp,
          updatedAt: timestamp,
        };
        state.stripeCreditReversals.set(key, reversal);
        return { ...reversal };
      },
      upsert: async ({
        where,
        create,
        update,
      }: {
        where: {
          stripeReversalKind_stripeReversalId: {
            stripeReversalKind: string;
            stripeReversalId: string;
          };
        };
        create: {
          stripePaymentId: string;
          stripeReversalKind: string;
          stripeReversalId: string;
          stripeAmount: number;
          stripeCurrency: string;
          status: string;
          active: boolean;
          progressionRank: number;
          stripeEventId: string;
          stripeEventCreatedAt: Date;
        };
        update: Partial<StripeCreditReversal>;
      }) => {
        const key = reversalKey(
          where.stripeReversalKind_stripeReversalId.stripeReversalKind,
          where.stripeReversalKind_stripeReversalId.stripeReversalId,
        );
        const existing = state.stripeCreditReversals.get(key);
        if (existing) {
          const updated = { ...existing, ...update, updatedAt: now() };
          state.stripeCreditReversals.set(key, updated);
          return { ...updated };
        }
        const timestamp = now();
        const reversal: StripeCreditReversal = {
          id: crypto.randomUUID(),
          ...create,
          revision: 1,
          createdAt: timestamp,
          updatedAt: timestamp,
        };
        state.stripeCreditReversals.set(key, reversal);
        return { ...reversal };
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: {
          id: string;
          revision: number;
          progressionRank: number;
          stripeEventId: string | null;
          stripeEventCreatedAt: Date | null;
        };
        data: Partial<StripeCreditReversal>;
      }) => {
        const entry = [...state.stripeCreditReversals.entries()].find(
          ([, reversal]) => reversal.id === where.id,
        );
        if (!entry) return { count: 0 };
        const [key, existing] = entry;
        const eventCreatedMatches =
          existing.stripeEventCreatedAt?.getTime() === where.stripeEventCreatedAt?.getTime();
        if (
          existing.revision !== where.revision ||
          existing.progressionRank !== where.progressionRank ||
          existing.stripeEventId !== where.stripeEventId ||
          !eventCreatedMatches
        ) {
          return { count: 0 };
        }
        state.stripeCreditReversals.set(key, {
          ...existing,
          ...data,
          updatedAt: now(),
        });
        return { count: 1 };
      },
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: Partial<
          Pick<
            StripeCreditReversal,
            "stripeAmount" | "stripeCurrency" | "status" | "active" | "revision"
          >
        >;
      }) => {
        const existing = [...state.stripeCreditReversals.values()].find(
          (reversal) => reversal.id === where.id,
        );
        if (!existing) {
          throw new Error("StripeCreditReversal not found");
        }
        const updated = { ...existing, ...data, updatedAt: now() };
        state.stripeCreditReversals.set(
          reversalKey(updated.stripeReversalKind, updated.stripeReversalId),
          updated,
        );
        return { ...updated };
      },
    },
    aiJob: {
      groupBy: async ({
        where,
        ...args
      }: GroupByArgs & {
        where?: { createdAt?: { gte?: Date; lt?: Date }; status?: string };
      }) => {
        const rows = [...state.aiJobs.values()].filter(
          (job) =>
            (!where?.status || job.status === where.status) &&
            matchesCreatedAt(job.createdAt, where?.createdAt),
        );
        return groupRows(rows as unknown as Record<string, unknown>[], args);
      },
      create: async ({
        data,
      }: {
        data: {
          userId: string;
          kind: string;
          provider: string;
          providerJobId?: string;
          idempotencyKeyHash?: string;
          requestFingerprint?: string;
          callbackNonceHash?: string;
          status: string;
          inputParams?: object;
          model?: string;
          usageUnits: number;
          reservedUsageUnits?: number;
          estimatedUsageUnits?: number;
          usageUnitUsdMicros?: number;
          usagePercent?: number;
        };
      }) => {
        if (
          data.idempotencyKeyHash &&
          [...state.aiJobs.values()].some(
            (job) =>
              job.userId === data.userId && job.idempotencyKeyHash === data.idempotencyKeyHash,
          )
        ) {
          throw Object.assign(
            new Error("Unique constraint failed on userId and idempotencyKeyHash"),
            { code: "P2002" },
          );
        }
        if (
          data.providerJobId &&
          [...state.aiJobs.values()].some(
            (job) => job.provider === data.provider && job.providerJobId === data.providerJobId,
          )
        ) {
          throw Object.assign(new Error("Unique constraint failed on provider and providerJobId"), {
            code: "P2002",
          });
        }
        const job: AiJob = {
          id: crypto.randomUUID(),
          userId: data.userId,
          kind: data.kind,
          provider: data.provider,
          providerJobId: data.providerJobId ?? null,
          idempotencyKeyHash: data.idempotencyKeyHash ?? null,
          requestFingerprint: data.requestFingerprint ?? null,
          callbackNonceHash: data.callbackNonceHash ?? null,
          status: data.status,
          inputParams: data.inputParams ?? null,
          model: data.model ?? null,
          resultFileId: null,
          usageUnits: data.usageUnits,
          reservedUsageUnits: data.reservedUsageUnits ?? null,
          estimatedUsageUnits: data.estimatedUsageUnits ?? null,
          usageUnitUsdMicros: data.usageUnitUsdMicros ?? null,
          usagePercent: data.usagePercent ?? 100,
          providerCostUsdMicros: null,
          usageSettledAt: null,
          error: null,
          providerPollLeaseExpiresAt: null,
          finalizationToken: null,
          finalizationLeaseExpiresAt: null,
          deletedAt: null,
          createdAt: now(),
          updatedAt: now(),
        };
        state.aiJobs.set(job.id, job);
        return { ...job };
      },
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: {
          status?: string;
          resultFileId?: string | null;
          error?: string | null;
          providerJobId?: string | null;
          inputParams?: unknown;
          deletedAt?: Date | null;
          providerPollLeaseExpiresAt?: Date | null;
          finalizationToken?: string | null;
          finalizationLeaseExpiresAt?: Date | null;
          usageUnits?: number;
          providerCostUsdMicros?: number | null;
          usageSettledAt?: Date | null;
        };
      }) => {
        const existing = state.aiJobs.get(where.id);
        if (!existing) {
          throw new Error("AiJob not found");
        }
        const updated: AiJob = {
          ...existing,
          ...data,
          updatedAt: now(),
        };
        state.aiJobs.set(where.id, updated);
        return { ...updated };
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: AiJobWhere;
        data: Partial<
          Pick<
            AiJob,
            | "status"
            | "resultFileId"
            | "error"
            | "providerJobId"
            | "idempotencyKeyHash"
            | "requestFingerprint"
            | "callbackNonceHash"
            | "inputParams"
            | "deletedAt"
            | "providerPollLeaseExpiresAt"
            | "finalizationToken"
            | "finalizationLeaseExpiresAt"
            | "usageUnits"
            | "providerCostUsdMicros"
            | "usageSettledAt"
            | "updatedAt"
          >
        >;
      }) => {
        let count = 0;
        for (const [id, job] of state.aiJobs) {
          if (matchesAiJobWhere(job, where)) {
            if (
              data.providerJobId &&
              [...state.aiJobs.values()].some(
                (candidate) =>
                  candidate.id !== id &&
                  candidate.provider === job.provider &&
                  candidate.providerJobId === data.providerJobId,
              )
            ) {
              throw Object.assign(
                new Error("Unique constraint failed on provider and providerJobId"),
                { code: "P2002" },
              );
            }
            state.aiJobs.set(id, {
              ...job,
              ...data,
              inputParams: "inputParams" in data ? null : job.inputParams,
              updatedAt: data.updatedAt ?? now(),
            });
            count++;
          }
        }
        return { count };
      },
      findUnique: async ({
        where,
        include,
        select,
      }: {
        where:
          | { id: string }
          | {
              userId_idempotencyKeyHash: {
                userId: string;
                idempotencyKeyHash: string;
              };
            }
          | {
              provider_providerJobId: {
                provider: string;
                providerJobId: string;
              };
            };
        include?: { resultFile?: unknown };
        select?: Record<string, unknown>;
      }) => {
        const job =
          "id" in where
            ? state.aiJobs.get(where.id)
            : "userId_idempotencyKeyHash" in where
              ? [...state.aiJobs.values()].find(
                  (candidate) =>
                    candidate.userId === where.userId_idempotencyKeyHash.userId &&
                    candidate.idempotencyKeyHash ===
                      where.userId_idempotencyKeyHash.idempotencyKeyHash,
                )
              : [...state.aiJobs.values()].find(
                  (candidate) =>
                    candidate.provider === where.provider_providerJobId.provider &&
                    candidate.providerJobId === where.provider_providerJobId.providerJobId,
                );
        return job ? aiJobWithResultFile(job, include, select) : null;
      },
      findFirst: async ({
        where,
        include,
        select,
      }: {
        where: AiJobWhere;
        include?: { resultFile?: unknown };
        select?: Record<string, unknown>;
      }) => {
        const job = [...state.aiJobs.values()].find((item) => matchesAiJobWhere(item, where));
        return job ? aiJobWithResultFile(job, include, select) : null;
      },
      count: async ({
        where,
      }: {
        where?: {
          userId?: string;
          kind?: string;
          status?: { in?: string[] };
          deletedAt?: null;
        };
      }) => {
        let jobs = [...state.aiJobs.values()];
        if (where?.userId) {
          jobs = jobs.filter((j) => j.userId === where.userId);
        }
        if (where?.kind) {
          jobs = jobs.filter((j) => j.kind === where.kind);
        }
        if (where?.status?.in) {
          jobs = jobs.filter((j) => where.status!.in!.includes(j.status));
        }
        if (where?.deletedAt === null) {
          jobs = jobs.filter((job) => job.deletedAt === null);
        }
        return jobs.length;
      },
      findMany: async ({
        where,
        orderBy,
        take,
        include,
        select,
      }: {
        where?: AiJobWhere;
        orderBy?:
          | { updatedAt: "asc" | "desc" }
          | Array<{ createdAt: "asc" | "desc" } | { id: "asc" | "desc" }>;
        take?: number;
        include?: { resultFile?: unknown };
        select?: Record<string, unknown>;
      }) => {
        const jobs = [...state.aiJobs.values()].filter(
          (job) => !where || matchesAiJobWhere(job, where),
        );
        if (Array.isArray(orderBy)) {
          jobs.sort((left, right) => {
            for (const ordering of orderBy) {
              if ("createdAt" in ordering) {
                const direction = ordering.createdAt === "asc" ? 1 : -1;
                const difference = left.createdAt.getTime() - right.createdAt.getTime();
                if (difference !== 0) return direction * difference;
              } else {
                const direction = ordering.id === "asc" ? 1 : -1;
                const difference = left.id === right.id ? 0 : left.id < right.id ? -1 : 1;
                if (difference !== 0) return direction * difference;
              }
            }
            return 0;
          });
        } else if (orderBy?.updatedAt) {
          const direction = orderBy.updatedAt === "asc" ? 1 : -1;
          jobs.sort(
            (left, right) => direction * (left.updatedAt.getTime() - right.updatedAt.getTime()),
          );
        }
        const page = take === undefined ? jobs : jobs.slice(0, take);
        return page.map((job) => aiJobWithResultFile(job, include, select));
      },
    },
    subscription: {
      count: async ({
        where,
      }: {
        where?: { status?: string; planId?: string; currentPeriodEnd?: { gt?: Date } };
      } = {}) =>
        [...state.subscriptions.values()].filter(
          (subscription) =>
            (!where?.status || subscription.status === where.status) &&
            (!where?.planId || subscription.planId === where.planId) &&
            (!where?.currentPeriodEnd?.gt ||
              (subscription.currentPeriodEnd !== null &&
                subscription.currentPeriodEnd.getTime() > where.currentPeriodEnd.gt.getTime())),
        ).length,
      findMany: async ({
        where,
      }: {
        where?: SubscriptionWhere;
        select?: Record<string, boolean>;
        orderBy?: unknown;
      } = {}) =>
        [...state.subscriptions.values()]
          .filter((subscription) => matchesSubscriptionWhere(subscription, where))
          .map((subscription) => ({ ...subscription })),
      groupBy: async ({ where, ...args }: GroupByArgs & { where?: SubscriptionWhere }) =>
        groupRows(
          [...state.subscriptions.values()].filter((subscription) =>
            matchesSubscriptionWhere(subscription, where),
          ) as unknown as Record<string, unknown>[],
          args,
        ),
      findFirst: async ({
        where,
      }: {
        where?: { userId?: string; status?: { notIn?: string[] } };
        select?: Record<string, boolean>;
      } = {}) => {
        const record = [...state.subscriptions.values()].find(
          (subscription) =>
            (!where?.userId || subscription.userId === where.userId) &&
            (!where?.status?.notIn || !where.status.notIn.includes(subscription.status)),
        );
        return record ? { ...record } : null;
      },
      upsert: async ({
        where,
        create,
        update,
      }: {
        where: { userId_planId: { userId: string; planId: string } };
        create: {
          userId: string;
          stripeSubscriptionId: string;
          status: string;
          planId: string;
          tier?: string | null;
          billingOfferId?: string | null;
          currentPeriodStart?: Date | null;
          currentPeriodEnd?: Date | null;
          cancelAtPeriodEnd?: boolean;
          cancelAt?: Date | null;
          stripeEventId?: string | null;
          stripeEventCreatedAt?: Date | null;
          stripeCanonicalObservedAt?: Date | null;
          stripeObservationRank?: string | null;
        };
        update: Partial<Subscription>;
      }) => {
        const key = subscriptionKey(where.userId_planId.userId, where.userId_planId.planId);
        const existing = state.subscriptions.get(key);
        const base: Subscription = existing ?? {
          userId: create.userId,
          stripeSubscriptionId: create.stripeSubscriptionId,
          status: create.status,
          planId: create.planId,
          tier: create.tier ?? null,
          billingOfferId: create.billingOfferId ?? null,
          currentPeriodStart: create.currentPeriodStart ?? null,
          currentPeriodEnd: create.currentPeriodEnd ?? null,
          cancelAtPeriodEnd: create.cancelAtPeriodEnd ?? false,
          cancelAt: create.cancelAt ?? null,
          stripeEventId: create.stripeEventId ?? null,
          stripeEventCreatedAt: create.stripeEventCreatedAt ?? null,
          stripeCanonicalObservedAt: create.stripeCanonicalObservedAt ?? null,
          stripeObservationRank: create.stripeObservationRank ?? null,
          createdAt: now(),
          updatedAt: now(),
        };
        // Prisma leaves a column alone when the update names it as undefined.
        const record: Subscription = {
          ...base,
          ...Object.fromEntries(Object.entries(update).filter(([, value]) => value !== undefined)),
          updatedAt: now(),
        };
        state.subscriptions.set(key, record);
        return { ...record };
      },
      findUnique: async ({
        where,
      }: {
        where: {
          userId_planId?: { userId: string; planId: string };
          stripeSubscriptionId?: string;
        };
      }) => {
        const record = where.userId_planId
          ? state.subscriptions.get(
              subscriptionKey(where.userId_planId.userId, where.userId_planId.planId),
            )
          : [...state.subscriptions.values()].find(
              (item) => item.stripeSubscriptionId === where.stripeSubscriptionId,
            );
        return record ? { ...record } : null;
      },
      update: async ({
        where,
        data,
      }: {
        where: { userId_planId: { userId: string; planId: string } };
        data: Partial<Subscription>;
      }) => {
        const key = subscriptionKey(where.userId_planId.userId, where.userId_planId.planId);
        const existing = state.subscriptions.get(key);
        if (!existing) {
          throw new Error("Subscription not found");
        }
        const updated: Subscription = {
          ...existing,
          ...data,
          updatedAt: now(),
        };
        state.subscriptions.set(key, updated);
        return { ...updated };
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: {
          userId: string;
          planId: string;
          stripeSubscriptionId: string;
          stripeEventCreatedAt: Date | null;
          stripeCanonicalObservedAt: Date | null;
          stripeEventId: string | null;
          stripeObservationRank: string | null;
        };
        data: Partial<Subscription>;
      }) => {
        const key = subscriptionKey(where.userId, where.planId);
        const existing = state.subscriptions.get(key);
        if (!existing) return { count: 0 };
        const eventCreatedMatches =
          existing.stripeEventCreatedAt?.getTime() === where.stripeEventCreatedAt?.getTime();
        const canonicalObservedMatches =
          existing.stripeCanonicalObservedAt?.getTime() ===
          where.stripeCanonicalObservedAt?.getTime();
        if (
          existing.stripeSubscriptionId !== where.stripeSubscriptionId ||
          existing.stripeEventId !== where.stripeEventId ||
          existing.stripeObservationRank !== where.stripeObservationRank ||
          !eventCreatedMatches ||
          !canonicalObservedMatches
        ) {
          return { count: 0 };
        }
        state.subscriptions.set(key, {
          ...existing,
          ...data,
          updatedAt: now(),
        });
        return { count: 1 };
      },
    },
    subscriptionEntitlementHold: {
      findFirst: async () => null,
      findMany: async () => [],
    },
    subscriptionGrant: {
      findFirst: async ({ where }: { where?: SubscriptionGrantWhere }) => {
        const grant = [...state.subscriptionGrants.values()]
          .filter((row) => matchesSubscriptionGrantWhere(row, where))
          .sort(
            (left, right) =>
              right.createdAt.getTime() - left.createdAt.getTime() ||
              compareStrings(right.id, left.id),
          )[0];
        return grant ? { ...grant } : null;
      },
      findMany: async ({ where, take }: { where?: SubscriptionGrantWhere; take?: number }) =>
        [...state.subscriptionGrants.values()]
          .filter((row) => matchesSubscriptionGrantWhere(row, where))
          .sort(
            (left, right) =>
              right.createdAt.getTime() - left.createdAt.getTime() ||
              compareStrings(right.id, left.id),
          )
          .slice(0, take)
          .map((row) => ({ ...row })),
      create: async ({
        data,
      }: {
        data: Omit<
          SubscriptionGrant,
          "id" | "revokedAt" | "revokedByUserId" | "createdAt" | "updatedAt"
        >;
      }) => {
        const timestamp = now();
        const row: SubscriptionGrant = {
          ...data,
          id: crypto.randomUUID(),
          revokedAt: null,
          revokedByUserId: null,
          createdAt: timestamp,
          updatedAt: timestamp,
        };
        state.subscriptionGrants.set(row.id, row);
        return { ...row };
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: SubscriptionGrantWhere;
        data: Partial<SubscriptionGrant>;
      }) => {
        let count = 0;
        for (const row of state.subscriptionGrants.values()) {
          if (!matchesSubscriptionGrantWhere(row, where)) continue;
          state.subscriptionGrants.set(row.id, {
            ...row,
            ...data,
            updatedAt: now(),
          });
          count += 1;
        }
        return { count };
      },
    },
    subscriptionCheckoutAttempt: {
      findUnique: async ({
        where,
      }: {
        where: { userId_planId: { userId: string; planId: string } };
      }) => {
        const attempt = state.subscriptionCheckoutAttempts.get(
          subscriptionKey(where.userId_planId.userId, where.userId_planId.planId),
        );
        return attempt ? { ...attempt } : null;
      },
      findFirst: async ({
        where,
      }: {
        where: { userId?: string; planId?: string; stripeCheckoutSessionId?: string | null };
      }) => {
        const attempt = [...state.subscriptionCheckoutAttempts.values()].find(
          (item) =>
            (where.userId === undefined || item.userId === where.userId) &&
            (where.planId === undefined || item.planId === where.planId) &&
            (where.stripeCheckoutSessionId === undefined ||
              item.stripeCheckoutSessionId === where.stripeCheckoutSessionId),
        );
        return attempt ? { ...attempt } : null;
      },
      findMany: async ({
        where,
      }: {
        where?: { userId?: string; stripeCheckoutSessionId?: { not: null } };
        select?: Record<string, boolean>;
      } = {}) =>
        [...state.subscriptionCheckoutAttempts.values()]
          .filter(
            (item) =>
              (where?.userId === undefined || item.userId === where.userId) &&
              (!where?.stripeCheckoutSessionId || item.stripeCheckoutSessionId !== null),
          )
          .map((item) => ({ ...item })),
      count: async ({ where }: { where?: { userId?: string } } = {}) =>
        [...state.subscriptionCheckoutAttempts.values()].filter(
          (item) => where?.userId === undefined || item.userId === where.userId,
        ).length,
      upsert: async ({
        where,
        create,
        update,
      }: {
        where: { userId_planId: { userId: string; planId: string } };
        create: {
          userId: string;
          planId: string;
          tier?: string | null;
          billingOfferId: string;
          checkoutKey: string;
          customerId?: string | null;
          paramsJson?: string | null;
          expiresAt: Date;
        };
        update: Partial<SubscriptionCheckoutAttempt>;
      }) => {
        const key = subscriptionKey(where.userId_planId.userId, where.userId_planId.planId);
        const existing = state.subscriptionCheckoutAttempts.get(key);
        const attempt: SubscriptionCheckoutAttempt = existing
          ? { ...existing, ...update, updatedAt: now() }
          : {
              userId: create.userId,
              planId: create.planId,
              tier: create.tier ?? null,
              billingOfferId: create.billingOfferId,
              checkoutKey: create.checkoutKey,
              customerId: create.customerId ?? null,
              paramsJson: create.paramsJson ?? null,
              expiresAt: create.expiresAt,
              stripeCheckoutSessionId: null,
              accountDeletionAt: null,
              recoveryLeaseToken: null,
              recoveryLeaseExpiresAt: null,
              recoveryAttempts: 0,
              recoveryLastError: null,
              recoveryInterventionAt: null,
              recoveryNotBefore: null,
              recoveryCompletedAt: null,
              createdAt: now(),
              updatedAt: now(),
            };
        state.subscriptionCheckoutAttempts.set(key, attempt);
        return { ...attempt };
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: {
          userId?: string;
          planId?: string;
          checkoutKey?: string;
          stripeCheckoutSessionId?: string | null;
          accountDeletionAt?: null;
        };
        data: Partial<SubscriptionCheckoutAttempt>;
      }) => {
        let count = 0;
        for (const [key, existing] of state.subscriptionCheckoutAttempts) {
          if (
            (where.userId !== undefined && existing.userId !== where.userId) ||
            (where.planId !== undefined && existing.planId !== where.planId) ||
            (where.checkoutKey !== undefined && existing.checkoutKey !== where.checkoutKey) ||
            (where.stripeCheckoutSessionId !== undefined &&
              existing.stripeCheckoutSessionId !== where.stripeCheckoutSessionId) ||
            (where.accountDeletionAt === null && existing.accountDeletionAt !== null)
          ) {
            continue;
          }
          state.subscriptionCheckoutAttempts.set(key, {
            ...existing,
            ...data,
            updatedAt: now(),
          });
          count++;
        }
        return { count };
      },
      deleteMany: async ({
        where,
      }: {
        where: {
          userId?: string;
          planId?: string;
          checkoutKey?: string;
          stripeCheckoutSessionId?: string;
        };
      }) => {
        let count = 0;
        for (const [key, existing] of state.subscriptionCheckoutAttempts) {
          if (
            (where.userId !== undefined && existing.userId !== where.userId) ||
            (where.planId !== undefined && existing.planId !== where.planId) ||
            (where.checkoutKey !== undefined && existing.checkoutKey !== where.checkoutKey) ||
            (where.stripeCheckoutSessionId !== undefined &&
              existing.stripeCheckoutSessionId !== where.stripeCheckoutSessionId)
          ) {
            continue;
          }
          state.subscriptionCheckoutAttempts.delete(key);
          count++;
        }
        return { count };
      },
    },
    topUpCheckoutAttempt: {
      create: async ({
        data,
      }: {
        data: Pick<
          TopUpCheckoutAttempt,
          "ownerUserId" | "stripeCustomerId" | "billingOfferId" | "status" | "expiresAt"
        > &
          Partial<
            Pick<TopUpCheckoutAttempt, "id" | "activeOwnerKey" | "checkoutKey" | "paramsJson">
          >;
      }) => {
        const timestamp = now();
        const generatedId = data.id ?? crypto.randomUUID();
        const attempt: TopUpCheckoutAttempt = {
          ...data,
          id: generatedId,
          activeOwnerKey: data.activeOwnerKey ?? null,
          checkoutKey: data.checkoutKey ?? `ai-top-up-checkout:${generatedId}`,
          stripeCheckoutSessionId: null,
          stripePaymentIntentId: null,
          paramsJson: data.paramsJson ?? null,
          createLeaseToken: null,
          createLeaseExpiresAt: null,
          recoveryLeaseToken: null,
          recoveryLeaseExpiresAt: null,
          recoveryAttempts: 0,
          recoveryLastError: null,
          recoveryNotBefore: null,
          recoveryInterventionAt: null,
          accountDeletionAt: null,
          fulfilledAt: null,
          refundId: null,
          refundStatus: null,
          refundStatusObservedAt: null,
          refundTargetAmount: null,
          refundSucceededAmount: 0,
          refundPendingAmount: 0,
          refundCurrency: null,
          refundNotBefore: null,
          refundLeaseToken: null,
          refundLeaseExpiresAt: null,
          refundAttempts: 0,
          refundLastError: null,
          refundInterventionAt: null,
          createdAt: timestamp,
          updatedAt: timestamp,
        };
        state.topUpCheckoutAttempts.set(attempt.id, attempt);
        return { ...attempt };
      },
      findUnique: async ({
        where,
      }: {
        where: {
          id?: string;
          activeOwnerKey?: string;
          checkoutKey?: string;
          stripeCheckoutSessionId?: string;
          stripePaymentIntentId?: string;
        };
        include?: { billingOffer?: boolean };
        select?: Record<string, boolean>;
      }) => {
        const attempt = [...state.topUpCheckoutAttempts.values()].find(
          (item) =>
            (where.id !== undefined && item.id === where.id) ||
            (where.activeOwnerKey !== undefined && item.activeOwnerKey === where.activeOwnerKey) ||
            (where.checkoutKey !== undefined && item.checkoutKey === where.checkoutKey) ||
            (where.stripeCheckoutSessionId !== undefined &&
              item.stripeCheckoutSessionId === where.stripeCheckoutSessionId) ||
            (where.stripePaymentIntentId !== undefined &&
              item.stripePaymentIntentId === where.stripePaymentIntentId),
        );
        return attempt ? { ...attempt } : null;
      },
      findFirst: async ({
        where,
        select,
      }: {
        where: TopUpCheckoutAttemptWhere;
        select?: Record<string, boolean>;
      }) => {
        const attempt = [...state.topUpCheckoutAttempts.values()].find((item) =>
          matchesTopUpCheckoutAttemptWhere(item, where),
        );
        if (!attempt) return null;
        return select
          ? Object.fromEntries(
              Object.entries(select)
                .filter(([, value]) => value)
                .map(([key]) => [key, attempt[key as keyof TopUpCheckoutAttempt]]),
            )
          : { ...attempt };
      },
      findMany: async ({
        where,
        orderBy,
        take,
      }: {
        where: TopUpCheckoutAttemptWhere;
        orderBy?: Array<{ refundNotBefore: "asc" | "desc" } | { createdAt: "asc" | "desc" }>;
        take?: number;
      }) => {
        const attempts = [...state.topUpCheckoutAttempts.values()]
          .filter((attempt) => matchesTopUpCheckoutAttemptWhere(attempt, where))
          .sort((left, right) => {
            for (const ordering of orderBy ?? []) {
              if ("refundNotBefore" in ordering) {
                const direction = ordering.refundNotBefore === "asc" ? 1 : -1;
                const difference =
                  (left.refundNotBefore?.getTime() ?? Number.NEGATIVE_INFINITY) -
                  (right.refundNotBefore?.getTime() ?? Number.NEGATIVE_INFINITY);
                if (difference !== 0) return direction * difference;
              } else {
                const direction = ordering.createdAt === "asc" ? 1 : -1;
                const difference = left.createdAt.getTime() - right.createdAt.getTime();
                if (difference !== 0) return direction * difference;
              }
            }
            return 0;
          });
        return (take === undefined ? attempts : attempts.slice(0, take)).map((attempt) => ({
          ...attempt,
        }));
      },
      count: async ({ where }: { where: TopUpCheckoutAttemptWhere }) =>
        [...state.topUpCheckoutAttempts.values()].filter((attempt) =>
          matchesTopUpCheckoutAttemptWhere(attempt, where),
        ).length,
      updateMany: async ({
        where,
        data,
      }: {
        where: TopUpCheckoutAttemptWhere;
        data: Partial<Omit<TopUpCheckoutAttempt, "refundAttempts">> & {
          refundAttempts?: number | { increment: number };
        };
      }) => {
        let count = 0;
        for (const [id, attempt] of state.topUpCheckoutAttempts) {
          if (!matchesTopUpCheckoutAttemptWhere(attempt, where)) continue;
          const { refundAttempts, recoveryAttempts, ...values } = data;
          state.topUpCheckoutAttempts.set(id, {
            ...attempt,
            ...values,
            refundAttempts:
              typeof refundAttempts === "number"
                ? refundAttempts
                : attempt.refundAttempts + (refundAttempts?.increment ?? 0),
            recoveryAttempts:
              typeof recoveryAttempts === "number"
                ? recoveryAttempts
                : (attempt.recoveryAttempts ?? 0) + (recoveryAttempts?.increment ?? 0),
            updatedAt: now(),
          });
          count++;
        }
        return { count };
      },
    },
    topUpDuplicateRefundAttempt: {
      findUnique: async ({ where }: { where: { id?: string; stripePaymentIntentId?: string } }) => {
        const row = [...state.topUpDuplicateRefundAttempts.values()].find(
          (item) =>
            (where.id !== undefined && item.id === where.id) ||
            (where.stripePaymentIntentId !== undefined &&
              item.stripePaymentIntentId === where.stripePaymentIntentId),
        );
        return row ? { ...row } : null;
      },
      create: async ({
        data,
      }: {
        data: Omit<
          TopUpDuplicateRefundAttempt,
          | "id"
          | "notBefore"
          | "leaseToken"
          | "leaseExpiresAt"
          | "attempts"
          | "refundId"
          | "refundedAmount"
          | "lastError"
          | "interventionAt"
          | "lastCanonicalCheckAt"
          | "createdAt"
          | "updatedAt"
        > &
          Partial<Pick<TopUpDuplicateRefundAttempt, "notBefore">>;
      }) => {
        if (
          [...state.topUpDuplicateRefundAttempts.values()].some(
            (item) => item.stripePaymentIntentId === data.stripePaymentIntentId,
          )
        )
          throw Object.assign(new Error("Unique constraint"), { code: "P2002" });
        const timestamp = now();
        const row: TopUpDuplicateRefundAttempt = {
          ...data,
          id: crypto.randomUUID(),
          notBefore: data.notBefore ?? timestamp,
          leaseToken: null,
          leaseExpiresAt: null,
          attempts: 0,
          refundId: null,
          refundedAmount: 0,
          lastError: null,
          interventionAt: null,
          lastCanonicalCheckAt: null,
          createdAt: timestamp,
          updatedAt: timestamp,
        };
        state.topUpDuplicateRefundAttempts.set(row.id, row);
        return { ...row };
      },
      findMany: async ({
        where,
        select,
        orderBy,
        take,
      }: {
        where?: {
          topUpAttemptId?: string;
          status?: string | { in?: string[] };
          stripePaymentIntentId?: { in: string[] };
          notBefore?: { lte: Date };
          OR?: Array<{ leaseExpiresAt: null | { lte: Date } }>;
        };
        select?: Record<string, boolean>;
        orderBy?: Array<{ notBefore?: "asc" | "desc"; createdAt?: "asc" | "desc" }>;
        take?: number;
      }) => {
        const rows = [...state.topUpDuplicateRefundAttempts.values()]
          .filter(
            (row) =>
              (!where?.topUpAttemptId || row.topUpAttemptId === where.topUpAttemptId) &&
              (where?.status === undefined ||
                (typeof where.status === "string"
                  ? row.status === where.status
                  : !where.status.in || where.status.in.includes(row.status))) &&
              (!where?.stripePaymentIntentId?.in ||
                where.stripePaymentIntentId.in.includes(row.stripePaymentIntentId)) &&
              (!where?.notBefore || row.notBefore.getTime() <= where.notBefore.lte.getTime()) &&
              (!where?.OR ||
                where.OR.some((condition) =>
                  condition.leaseExpiresAt === null
                    ? row.leaseExpiresAt === null
                    : row.leaseExpiresAt !== null &&
                      row.leaseExpiresAt.getTime() <= condition.leaseExpiresAt.lte.getTime(),
                )),
          )
          .sort((left, right) => {
            for (const ordering of orderBy ?? []) {
              if (ordering.notBefore) {
                const result = left.notBefore.getTime() - right.notBefore.getTime();
                if (result !== 0) return ordering.notBefore === "asc" ? result : -result;
              }
              if (ordering.createdAt) {
                const result = left.createdAt.getTime() - right.createdAt.getTime();
                if (result !== 0) return ordering.createdAt === "asc" ? result : -result;
              }
            }
            return 0;
          })
          .slice(0, take ?? Number.MAX_SAFE_INTEGER);
        return rows.map((row) =>
          select
            ? Object.fromEntries(
                Object.entries(select)
                  .filter(([, value]) => value)
                  .map(([key]) => [key, row[key as keyof TopUpDuplicateRefundAttempt]]),
              )
            : { ...row },
        );
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: {
          id?: string;
          status?: string;
          leaseToken?: string | null;
          updatedAt?: Date;
          amount?: number;
          OR?: Array<{ leaseExpiresAt: null | { lte: Date } }>;
        };
        data: Partial<Omit<TopUpDuplicateRefundAttempt, "attempts">> & {
          attempts?: number | { increment: number };
        };
      }) => {
        let count = 0;
        for (const [id, row] of state.topUpDuplicateRefundAttempts) {
          if (
            (where.id !== undefined && row.id !== where.id) ||
            (where.status !== undefined && row.status !== where.status) ||
            (where.leaseToken !== undefined && row.leaseToken !== where.leaseToken) ||
            (where.updatedAt !== undefined &&
              row.updatedAt.getTime() !== where.updatedAt.getTime()) ||
            (where.amount !== undefined && row.amount !== where.amount)
          )
            continue;
          if (
            where.OR &&
            !where.OR.some((condition) =>
              condition.leaseExpiresAt === null
                ? row.leaseExpiresAt === null
                : row.leaseExpiresAt !== null &&
                  row.leaseExpiresAt.getTime() <= condition.leaseExpiresAt.lte.getTime(),
            )
          )
            continue;
          const { attempts, ...values } = data;
          state.topUpDuplicateRefundAttempts.set(id, {
            ...row,
            ...values,
            attempts:
              typeof attempts === "number" ? attempts : row.attempts + (attempts?.increment ?? 0),
            updatedAt: now(),
          });
          count++;
        }
        return { count };
      },
      count: async ({ where }: { where: { ownerUserId?: string; status?: { in: string[] } } }) =>
        [...state.topUpDuplicateRefundAttempts.values()].filter(
          (row) =>
            (where.ownerUserId === undefined || row.ownerUserId === where.ownerUserId) &&
            (where.status === undefined || where.status.in.includes(row.status)),
        ).length,
    },
    topUpCheckoutResolution: {
      findUnique: async ({ where }: { where: { id?: string; topUpAttemptId?: string } }) => {
        const row = [...state.topUpCheckoutResolutions.values()].find(
          (item) =>
            (where.id !== undefined && item.id === where.id) ||
            (where.topUpAttemptId !== undefined && item.topUpAttemptId === where.topUpAttemptId),
        );
        return row ? { ...row } : null;
      },
      findMany: async ({
        where,
        select,
        take,
      }: {
        where?: { status?: string | { in: string[] }; ownerUserId?: string };
        orderBy?: { updatedAt: "asc" | "desc" };
        select?: Record<string, boolean>;
        take?: number;
      }) => {
        const rows = [...state.topUpCheckoutResolutions.values()]
          .filter(
            (row) =>
              (where?.status === undefined ||
                (typeof where.status === "string"
                  ? row.status === where.status
                  : where.status.in.includes(row.status))) &&
              (where?.ownerUserId === undefined || row.ownerUserId === where.ownerUserId),
          )
          .sort((left, right) => left.updatedAt.getTime() - right.updatedAt.getTime())
          .slice(0, take ?? Number.MAX_SAFE_INTEGER);
        return rows.map((row) =>
          select
            ? Object.fromEntries(
                Object.entries(select)
                  .filter(([, value]) => value)
                  .map(([key]) => [key, row[key as keyof TopUpCheckoutResolution]]),
              )
            : { ...row },
        );
      },
      create: async ({
        data,
      }: {
        data: Omit<
          TopUpCheckoutResolution,
          | "id"
          | "revision"
          | "lastError"
          | "operatorUserId"
          | "operatorReason"
          | "operatorEvidence"
          | "operatorActionAt"
          | "operatorLeaseToken"
          | "operatorLeaseExpiresAt"
          | "operatorAbsenceObservedAt"
          | "createdAt"
          | "updatedAt"
        > &
          Partial<
            Pick<
              TopUpCheckoutResolution,
              | "lastError"
              | "operatorUserId"
              | "operatorReason"
              | "operatorEvidence"
              | "operatorActionAt"
              | "operatorLeaseToken"
              | "operatorLeaseExpiresAt"
              | "operatorAbsenceObservedAt"
            >
          >;
      }) => {
        if (
          [...state.topUpCheckoutResolutions.values()].some(
            (item) => item.topUpAttemptId === data.topUpAttemptId,
          )
        )
          throw Object.assign(new Error("Unique constraint"), { code: "P2002" });
        const timestamp = now();
        const row: TopUpCheckoutResolution = {
          ...data,
          id: crypto.randomUUID(),
          revision: 0,
          lastError: data.lastError ?? null,
          operatorUserId: data.operatorUserId ?? null,
          operatorReason: data.operatorReason ?? null,
          operatorEvidence: data.operatorEvidence ?? null,
          operatorActionAt: data.operatorActionAt ?? null,
          operatorLeaseToken: data.operatorLeaseToken ?? null,
          operatorLeaseExpiresAt: data.operatorLeaseExpiresAt ?? null,
          operatorAbsenceObservedAt: data.operatorAbsenceObservedAt ?? null,
          createdAt: timestamp,
          updatedAt: timestamp,
        };
        state.topUpCheckoutResolutions.set(row.topUpAttemptId, row);
        return { ...row };
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: {
          id?: string;
          topUpAttemptId?: string;
          revision?: number;
          status?: string | { in: string[] };
          operatorLeaseToken?: string;
          operatorLeaseExpiresAt?: { gt?: Date };
          OR?: Array<{ operatorLeaseExpiresAt: null | { lte: Date } }>;
        };
        data: Partial<TopUpCheckoutResolution> & { revision?: { increment: number } };
      }) => {
        let count = 0;
        for (const [key, row] of state.topUpCheckoutResolutions) {
          if (
            (where.id !== undefined && row.id !== where.id) ||
            (where.topUpAttemptId !== undefined && row.topUpAttemptId !== where.topUpAttemptId) ||
            (where.revision !== undefined && row.revision !== where.revision) ||
            (where.status !== undefined &&
              (typeof where.status === "string"
                ? row.status !== where.status
                : !where.status.in.includes(row.status))) ||
            (where.operatorLeaseToken !== undefined &&
              row.operatorLeaseToken !== where.operatorLeaseToken)
          )
            continue;
          if (
            where.operatorLeaseExpiresAt?.gt &&
            (!row.operatorLeaseExpiresAt ||
              row.operatorLeaseExpiresAt.getTime() <= where.operatorLeaseExpiresAt.gt.getTime())
          )
            continue;
          if (
            where.OR &&
            !where.OR.some((condition) =>
              condition.operatorLeaseExpiresAt === null
                ? row.operatorLeaseExpiresAt == null
                : row.operatorLeaseExpiresAt != null &&
                  row.operatorLeaseExpiresAt.getTime() <=
                    condition.operatorLeaseExpiresAt.lte.getTime(),
            )
          )
            continue;
          const { revision, ...values } = data;
          state.topUpCheckoutResolutions.set(key, {
            ...row,
            ...values,
            revision: revision ? row.revision + revision.increment : row.revision,
            updatedAt: now(),
          });
          count++;
        }
        return { count };
      },
      count: async ({ where }: { where: { ownerUserId?: string; status?: { in: string[] } } }) =>
        [...state.topUpCheckoutResolutions.values()].filter(
          (row) =>
            (where.ownerUserId === undefined || row.ownerUserId === where.ownerUserId) &&
            (where.status === undefined || where.status.in.includes(row.status)),
        ).length,
    },
    billingRefundAttempt: {
      upsert: async ({
        where,
        create,
        update,
      }: {
        where: { sourceKey: string };
        create: Pick<
          BillingRefundAttempt,
          | "disposition"
          | "sourceKey"
          | "stripeCustomerId"
          | "stripeCheckoutSessionId"
          | "stripeSubscriptionId"
          | "stripeInvoiceId"
          | "stripePaymentIntentId"
          | "status"
          | "notBefore"
        >;
        update: Partial<BillingRefundAttempt>;
      }) => {
        const existing = [...state.billingRefundAttempts.values()].find(
          (attempt) => attempt.sourceKey === where.sourceKey,
        );
        if (existing) {
          const updated = { ...existing, ...update, updatedAt: now() };
          state.billingRefundAttempts.set(existing.id, updated);
          return { ...updated };
        }
        const timestamp = now();
        const attempt: BillingRefundAttempt = {
          id: crypto.randomUUID(),
          ...create,
          cancellationCompletedAt: null,
          targetAmount: null,
          succeededAmount: 0,
          pendingAmount: 0,
          currency: null,
          refundId: null,
          refundStatus: null,
          refundStatusObservedAt: null,
          leaseToken: null,
          leaseExpiresAt: null,
          attempts: 0,
          lastError: null,
          interventionAt: null,
          createdAt: timestamp,
          updatedAt: timestamp,
        };
        state.billingRefundAttempts.set(attempt.id, attempt);
        return { ...attempt };
      },
      findUnique: async ({
        where,
      }: {
        where: {
          id?: string;
          sourceKey?: string;
          stripePaymentIntentId?: string;
        };
      }) => {
        const attempt = [...state.billingRefundAttempts.values()].find(
          (item) =>
            (where.id !== undefined && item.id === where.id) ||
            (where.sourceKey !== undefined && item.sourceKey === where.sourceKey) ||
            (where.stripePaymentIntentId !== undefined &&
              item.stripePaymentIntentId === where.stripePaymentIntentId),
        );
        return attempt ? { ...attempt } : null;
      },
      findMany: async ({
        where,
        orderBy,
        take,
      }: {
        where: BillingRefundAttemptWhere;
        orderBy?: Array<{ notBefore: "asc" | "desc" } | { createdAt: "asc" | "desc" }>;
        take?: number;
      }) => {
        const attempts = [...state.billingRefundAttempts.values()]
          .filter((attempt) => matchesBillingRefundAttemptWhere(attempt, where))
          .sort((left, right) => {
            for (const ordering of orderBy ?? []) {
              if ("notBefore" in ordering) {
                const direction = ordering.notBefore === "asc" ? 1 : -1;
                const difference =
                  (left.notBefore?.getTime() ?? Number.NEGATIVE_INFINITY) -
                  (right.notBefore?.getTime() ?? Number.NEGATIVE_INFINITY);
                if (difference !== 0) return direction * difference;
              } else {
                const direction = ordering.createdAt === "asc" ? 1 : -1;
                const difference = left.createdAt.getTime() - right.createdAt.getTime();
                if (difference !== 0) return direction * difference;
              }
            }
            return 0;
          });
        return (take === undefined ? attempts : attempts.slice(0, take)).map((attempt) => ({
          ...attempt,
        }));
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: BillingRefundAttemptWhere;
        data: Partial<Omit<BillingRefundAttempt, "attempts">> & {
          attempts?: number | { increment: number };
        };
      }) => {
        let count = 0;
        for (const [id, attempt] of state.billingRefundAttempts) {
          if (!matchesBillingRefundAttemptWhere(attempt, where)) continue;
          const { attempts, ...values } = data;
          state.billingRefundAttempts.set(id, {
            ...attempt,
            ...values,
            attempts:
              typeof attempts === "number"
                ? attempts
                : attempt.attempts + (attempts?.increment ?? 0),
            updatedAt: now(),
          });
          count++;
        }
        return { count };
      },
    },
    billingOffer: {
      findUnique: async ({ where }: { where: { id?: string; stripePriceId?: string } }) => {
        const offer = [...state.billingOffers.values()].find(
          (item) =>
            (where.id !== undefined && item.id === where.id) ||
            (where.stripePriceId !== undefined && item.stripePriceId === where.stripePriceId),
        );
        return offer ? { ...offer } : null;
      },
      findFirst: async ({
        where,
      }: {
        where?: { kind?: string; tier?: string | null; checkoutEnabled?: boolean };
        orderBy?: unknown;
      } = {}) => {
        const rows = [...state.billingOffers.values()]
          .filter(
            (offer) =>
              (where?.kind === undefined || offer.kind === where.kind) &&
              (where?.tier === undefined || (offer.tier ?? null) === where.tier) &&
              (where?.checkoutEnabled === undefined ||
                offer.checkoutEnabled === where.checkoutEnabled),
          )
          // findCheckoutBillingOffer orders by updatedAt then id, both desc.
          .sort((left, right) => {
            const byUpdated = right.updatedAt.getTime() - left.updatedAt.getTime();
            if (byUpdated !== 0) return byUpdated;
            return right.id < left.id ? -1 : right.id > left.id ? 1 : 0;
          });
        return rows.length === 0 ? null : { ...rows[0] };
      },
    },
    aiOperationModel: {
      findMany: async () =>
        [...state.aiOperationModels.values()]
          .map((row) => ({ ...row }))
          .sort(
            (a, b) =>
              a.operation.localeCompare(b.operation) ||
              a.sortOrder - b.sortOrder ||
              a.modelId.localeCompare(b.modelId),
          ),
      upsert: async ({
        where,
        create,
        update,
      }: {
        where: { operation_modelId: { operation: string; modelId: string } };
        create: Omit<AiOperationModel, "createdAt" | "updatedAt">;
        update: Partial<Omit<AiOperationModel, "operation" | "modelId">>;
      }) => {
        const key = `${where.operation_modelId.operation}\u0000${where.operation_modelId.modelId}`;
        const existing = state.aiOperationModels.get(key);
        const record: AiOperationModel = existing
          ? { ...existing, ...update, updatedAt: now() }
          : {
              ...create,
              usagePercent: create.usagePercent ?? 100,
              createdAt: now(),
              updatedAt: now(),
            };
        state.aiOperationModels.set(key, record);
        return { ...record };
      },
      deleteMany: async ({ where }: { where: { operation?: string; modelId?: string } }) => {
        let count = 0;
        for (const [key, row] of [...state.aiOperationModels]) {
          if (where.operation !== undefined && where.operation !== row.operation) continue;
          if (where.modelId !== undefined && where.modelId !== row.modelId) continue;
          state.aiOperationModels.delete(key);
          count++;
        }
        return { count };
      },
    },
    aiSetting: {
      findMany: async ({
        orderBy,
      }: {
        select?: unknown;
        orderBy?: { key?: "asc" | "desc" };
      } = {}) => {
        const rows = [...state.aiSettings.values()].map((row) => ({ ...row }));
        if (orderBy?.key) {
          rows.sort((a, b) =>
            orderBy.key === "desc" ? b.key.localeCompare(a.key) : a.key.localeCompare(b.key),
          );
        }
        return rows;
      },
      upsert: async ({
        where,
        create,
        update,
      }: {
        where: { key: string };
        create: { key: string; value: string; updatedBy?: string | null };
        update: { value?: string; updatedBy?: string | null };
      }) => {
        const existing = state.aiSettings.get(where.key);
        const record: AiSetting = existing
          ? { ...existing, ...update, updatedAt: now() }
          : {
              key: create.key,
              value: create.value,
              updatedBy: create.updatedBy ?? null,
              createdAt: now(),
              updatedAt: now(),
            };
        state.aiSettings.set(record.key, record);
        return { ...record };
      },
      deleteMany: async ({ where }: { where: { key?: string } }) => {
        let count = 0;
        for (const key of [...state.aiSettings.keys()]) {
          if (where.key !== undefined && where.key !== key) continue;
          state.aiSettings.delete(key);
          count++;
        }
        return { count };
      },
    },
    aiStorageCleanup: {
      createMany: async ({
        data,
        skipDuplicates,
      }: {
        data: Array<{
          objectKey: string;
          aiJobId?: string | null;
          leaseToken?: string | null;
          state: string;
          notBefore: Date;
        }>;
        skipDuplicates?: boolean;
      }) => {
        let count = 0;
        for (const item of data) {
          if (state.aiStorageCleanups.has(item.objectKey)) {
            if (skipDuplicates) continue;
            throw Object.assign(new Error("AI storage cleanup already exists"), {
              code: "P2002",
            });
          }
          const timestamp = now();
          state.aiStorageCleanups.set(item.objectKey, {
            objectKey: item.objectKey,
            aiJobId: item.aiJobId ?? null,
            leaseToken: item.leaseToken ?? null,
            state: item.state,
            notBefore: item.notBefore,
            createdAt: timestamp,
            updatedAt: timestamp,
          });
          count++;
        }
        return { count };
      },
      create: async ({
        data,
      }: {
        data: {
          objectKey: string;
          aiJobId?: string | null;
          leaseToken?: string | null;
          state: string;
          notBefore: Date;
        };
      }) => {
        if (state.aiStorageCleanups.has(data.objectKey)) {
          throw Object.assign(new Error("AI storage cleanup already exists"), {
            code: "P2002",
          });
        }
        const record: AiStorageCleanup = {
          objectKey: data.objectKey,
          aiJobId: data.aiJobId ?? null,
          leaseToken: data.leaseToken ?? null,
          state: data.state,
          notBefore: data.notBefore,
          createdAt: now(),
          updatedAt: now(),
        };
        state.aiStorageCleanups.set(record.objectKey, record);
        return { ...record };
      },
      upsert: async ({
        where,
        create,
        update,
      }: {
        where: { objectKey: string };
        create: {
          objectKey: string;
          aiJobId?: string | null;
          leaseToken?: string | null;
          state: string;
          notBefore: Date;
        };
        update: {
          aiJobId?: string | null;
          leaseToken?: string | null;
          state?: string;
          notBefore?: Date;
        };
      }) => {
        const existing = state.aiStorageCleanups.get(where.objectKey);
        const record: AiStorageCleanup = existing
          ? { ...existing, ...update, updatedAt: now() }
          : {
              objectKey: create.objectKey,
              aiJobId: create.aiJobId ?? null,
              leaseToken: create.leaseToken ?? null,
              state: create.state,
              notBefore: create.notBefore,
              createdAt: now(),
              updatedAt: now(),
            };
        state.aiStorageCleanups.set(record.objectKey, record);
        return { ...record };
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: {
          objectKey?: string | { in: string[] };
          state?: string;
          notBefore?: Date;
          leaseToken?: string | null;
          OR?: {
            leaseToken?: string | null;
            notBefore?: { lte: Date };
          }[];
        };
        data: Partial<Pick<AiStorageCleanup, "notBefore" | "aiJobId" | "leaseToken" | "state">>;
      }) => {
        let count = 0;
        for (const [objectKey, cleanup] of state.aiStorageCleanups) {
          if (
            (!where.objectKey ||
              (typeof where.objectKey === "string"
                ? objectKey === where.objectKey
                : where.objectKey.in.includes(objectKey))) &&
            (!where.state || cleanup.state === where.state) &&
            (!where.notBefore || cleanup.notBefore.getTime() === where.notBefore.getTime()) &&
            (where.leaseToken === undefined || cleanup.leaseToken === where.leaseToken) &&
            (!where.OR ||
              where.OR.some(
                (candidate) =>
                  (candidate.leaseToken !== undefined &&
                    cleanup.leaseToken === candidate.leaseToken) ||
                  (candidate.notBefore?.lte !== undefined &&
                    cleanup.notBefore.getTime() <= candidate.notBefore.lte.getTime()),
              ))
          ) {
            state.aiStorageCleanups.set(objectKey, {
              ...cleanup,
              ...data,
              updatedAt: now(),
            });
            count++;
          }
        }
        return { count };
      },
      findFirst: async ({
        where,
      }: {
        where: {
          objectKey?: string;
          aiJobId?: string | null;
          state?: string;
          leaseToken?: string | null;
        };
        select?: Record<string, boolean>;
      }) => {
        const cleanup = [...state.aiStorageCleanups.values()].find(
          (item) =>
            (!where.objectKey || item.objectKey === where.objectKey) &&
            (where.aiJobId === undefined || item.aiJobId === where.aiJobId) &&
            (!where.state || item.state === where.state) &&
            (where.leaseToken === undefined || item.leaseToken === where.leaseToken),
        );
        return cleanup ? { ...cleanup } : null;
      },
      deleteMany: async ({
        where,
      }: {
        where: { objectKey?: string; leaseToken?: string | null };
      }) => {
        let count = 0;
        for (const objectKey of state.aiStorageCleanups.keys()) {
          const cleanup = state.aiStorageCleanups.get(objectKey);
          if (
            (!where.objectKey || objectKey === where.objectKey) &&
            (where.leaseToken === undefined || cleanup?.leaseToken === where.leaseToken)
          ) {
            state.aiStorageCleanups.delete(objectKey);
            count++;
          }
        }
        return { count };
      },
      findMany: async ({
        where,
        orderBy,
        take,
        select,
      }: {
        where: {
          notBefore?: { lte: Date };
          objectKey?: { in: string[] };
        };
        orderBy?: { notBefore: "asc" | "desc" };
        take?: number;
        select?: Record<string, boolean>;
      }) => {
        const direction = orderBy?.notBefore === "desc" ? -1 : 1;
        const records = [...state.aiStorageCleanups.values()]
          .filter(
            (cleanup) =>
              (!where.notBefore || cleanup.notBefore.getTime() <= where.notBefore.lte.getTime()) &&
              (!where.objectKey || where.objectKey.in.includes(cleanup.objectKey)),
          )
          .sort(
            (left, right) => direction * (left.notBefore.getTime() - right.notBefore.getTime()),
          );
        return (take === undefined ? records : records.slice(0, take)).map((record) => ({
          ...record,
        }));
      },
    },
    aiRemoteJobCleanup: {
      upsert: async ({
        where,
        create,
        update,
      }: {
        where: {
          provider_providerJobId: {
            provider: string;
            providerJobId: string;
          };
        };
        create: {
          provider: string;
          providerJobId: string;
          notBefore: Date;
        };
        update: { notBefore: Date };
      }) => {
        const key = `${where.provider_providerJobId.provider}:${where.provider_providerJobId.providerJobId}`;
        const existing = state.aiRemoteJobCleanups.get(key);
        const record: AiRemoteJobCleanup = existing
          ? { ...existing, ...update, updatedAt: now() }
          : {
              ...create,
              leaseExpiresAt: null,
              attempts: 0,
              lastError: null,
              createdAt: now(),
              updatedAt: now(),
            };
        state.aiRemoteJobCleanups.set(key, record);
        return { ...record };
      },
      findMany: async ({
        where,
        orderBy,
        take,
      }: {
        where: {
          notBefore: { lte: Date };
          OR: Array<{ leaseExpiresAt: null } | { leaseExpiresAt: { lte: Date } }>;
        };
        orderBy?: { notBefore: "asc" | "desc" };
        take?: number;
      }) => {
        const records = [...state.aiRemoteJobCleanups.values()]
          .filter(
            (record) =>
              record.notBefore.getTime() <= where.notBefore.lte.getTime() &&
              (record.leaseExpiresAt === null ||
                record.leaseExpiresAt.getTime() <= where.notBefore.lte.getTime()),
          )
          .sort((left, right) => {
            const direction = orderBy?.notBefore === "desc" ? -1 : 1;
            return direction * (left.notBefore.getTime() - right.notBefore.getTime());
          });
        return (take === undefined ? records : records.slice(0, take)).map((record) => ({
          ...record,
        }));
      },
      findUnique: async ({
        where,
      }: {
        where: {
          provider_providerJobId: {
            provider: string;
            providerJobId: string;
          };
        };
      }) => {
        const key = `${where.provider_providerJobId.provider}:${where.provider_providerJobId.providerJobId}`;
        const record = state.aiRemoteJobCleanups.get(key);
        return record ? { ...record } : null;
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: {
          provider: string;
          providerJobId: string;
          notBefore?: { lte: Date };
          leaseExpiresAt?: Date;
          OR?: Array<{ leaseExpiresAt: null } | { leaseExpiresAt: { lte: Date } }>;
        };
        data: {
          notBefore?: Date;
          leaseExpiresAt?: Date | null;
          attempts?: { increment: number };
          lastError?: string | null;
        };
      }) => {
        const key = `${where.provider}:${where.providerJobId}`;
        const existing = state.aiRemoteJobCleanups.get(key);
        const leaseMatches =
          where.leaseExpiresAt === undefined ||
          existing?.leaseExpiresAt?.getTime() === where.leaseExpiresAt.getTime();
        const dueMatches =
          !where.notBefore ||
          (existing !== undefined && existing.notBefore.getTime() <= where.notBefore.lte.getTime());
        const claimable =
          !where.OR ||
          (existing !== undefined &&
            (existing.leaseExpiresAt === null ||
              existing.leaseExpiresAt.getTime() <=
                (where.OR.find(
                  (
                    condition,
                  ): condition is {
                    leaseExpiresAt: { lte: Date };
                  } => condition.leaseExpiresAt !== null,
                )?.leaseExpiresAt.lte.getTime() ?? Number.NEGATIVE_INFINITY)));
        if (!existing || !leaseMatches || !dueMatches || !claimable) {
          return { count: 0 };
        }
        const updated: AiRemoteJobCleanup = {
          ...existing,
          ...(data.notBefore ? { notBefore: data.notBefore } : {}),
          ...(data.leaseExpiresAt !== undefined ? { leaseExpiresAt: data.leaseExpiresAt } : {}),
          ...(data.lastError !== undefined ? { lastError: data.lastError } : {}),
          attempts: existing.attempts + (data.attempts?.increment ?? 0),
          updatedAt: now(),
        };
        state.aiRemoteJobCleanups.set(key, updated);
        return { count: 1 };
      },
      deleteMany: async ({
        where,
      }: {
        where: {
          provider: string;
          providerJobId: string;
          leaseExpiresAt: Date;
        };
      }) => {
        const key = `${where.provider}:${where.providerJobId}`;
        const existing = state.aiRemoteJobCleanups.get(key);
        if (!existing || existing.leaseExpiresAt?.getTime() !== where.leaseExpiresAt.getTime()) {
          return { count: 0 };
        }
        state.aiRemoteJobCleanups.delete(key);
        return { count: 1 };
      },
    },
    storageMultipartCleanup: {
      createMany: async ({
        data,
        skipDuplicates,
      }: {
        data: Array<{
          objectKey: string;
          uploadId: string;
          leaseToken?: string | null;
          notBefore: Date;
        }>;
        skipDuplicates?: boolean;
      }) => {
        let count = 0;
        for (const item of data) {
          const key = `${item.objectKey}\0${item.uploadId}`;
          if (state.storageMultipartCleanups.has(key)) {
            if (skipDuplicates) continue;
            throw Object.assign(new Error("Multipart cleanup already exists"), {
              code: "P2002",
            });
          }
          const timestamp = now();
          state.storageMultipartCleanups.set(key, {
            objectKey: item.objectKey,
            uploadId: item.uploadId,
            leaseToken: item.leaseToken ?? null,
            notBefore: item.notBefore,
            attempts: item.attempts ?? 0,
            lastError: item.lastError ?? null,
            interventionAt: item.interventionAt ?? null,
            status: item.status ?? "pending",
            revision: item.revision ?? 0,
            createdAt: timestamp,
            updatedAt: timestamp,
          });
          count++;
        }
        return { count };
      },
      findFirst: async ({
        where,
      }: {
        where: { objectKey?: string; uploadId?: string; status?: string | { in: string[] } };
      }) => {
        const row = [...state.storageMultipartCleanups.values()].find(
          (item) =>
            (where.objectKey === undefined || item.objectKey === where.objectKey) &&
            (where.uploadId === undefined || item.uploadId === where.uploadId) &&
            (where.status === undefined ||
              (typeof where.status === "string"
                ? item.status === where.status
                : where.status.in.includes(item.status))),
        );
        return row ? { ...row } : null;
      },
      findMany: async ({
        where,
        take,
      }: {
        where?: { notBefore?: { lte: Date }; status?: string | { in: string[] } };
        orderBy?: unknown;
        take?: number;
      } = {}) => {
        const rows = [...state.storageMultipartCleanups.values()]
          .filter(
            (item) =>
              !where?.notBefore || item.notBefore.getTime() <= where.notBefore.lte.getTime(),
          )
          .filter(
            (item) =>
              !where?.status ||
              (typeof where.status === "string"
                ? item.status === where.status
                : where.status.in.includes(item.status)),
          )
          .sort(
            (left, right) =>
              left.notBefore.getTime() - right.notBefore.getTime() ||
              left.createdAt.getTime() - right.createdAt.getTime(),
          )
          .slice(0, take ?? Number.MAX_SAFE_INTEGER);
        return rows.map((row) => ({ ...row }));
      },
      count: async ({
        where,
      }: {
        where?: { objectKey?: string; status?: string | { in: string[] } };
      } = {}) => {
        return [...state.storageMultipartCleanups.values()].filter(
          (row) =>
            (where?.objectKey === undefined || row.objectKey === where.objectKey) &&
            (where?.status === undefined ||
              (typeof where.status === "string"
                ? row.status === where.status
                : where.status.in.includes(row.status))),
        ).length;
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: {
          objectKey?: string;
          uploadId?: string;
          status?: string;
          revision?: number;
          leaseToken?: string | null;
          notBefore?: Date;
        };
        data: Partial<
          Pick<
            StorageMultipartCleanupRecord,
            | "leaseToken"
            | "notBefore"
            | "attempts"
            | "lastError"
            | "interventionAt"
            | "status"
            | "revision"
            | "operatorUserId"
            | "operatorReason"
            | "operatorEvidence"
            | "terminalizedAt"
          >
        > & { revision?: { increment: number } };
      }) => {
        let count = 0;
        for (const [key, row] of state.storageMultipartCleanups) {
          if (
            (where.objectKey !== undefined && row.objectKey !== where.objectKey) ||
            (where.uploadId !== undefined && row.uploadId !== where.uploadId) ||
            (where.status !== undefined &&
              (typeof where.status === "string"
                ? row.status !== where.status
                : !where.status.in.includes(row.status))) ||
            (where.revision !== undefined && row.revision !== where.revision) ||
            (where.leaseToken !== undefined && row.leaseToken !== where.leaseToken) ||
            (where.notBefore !== undefined && row.notBefore.getTime() !== where.notBefore.getTime())
          )
            continue;
          state.storageMultipartCleanups.set(key, {
            ...row,
            ...data,
            ...(data.revision && typeof data.revision === "object"
              ? { revision: row.revision + data.revision.increment }
              : {}),
            updatedAt: now(),
          });
          count++;
        }
        return { count };
      },
      deleteMany: async ({
        where,
      }: {
        where: {
          objectKey?: string;
          uploadId?: string;
          leaseToken?: string | null;
          status?: string;
          revision?: number;
        };
      }) => {
        let count = 0;
        for (const [key, row] of state.storageMultipartCleanups) {
          if (
            (where.objectKey !== undefined && row.objectKey !== where.objectKey) ||
            (where.uploadId !== undefined && row.uploadId !== where.uploadId) ||
            (where.leaseToken !== undefined && row.leaseToken !== where.leaseToken) ||
            (where.status !== undefined && row.status !== where.status) ||
            (where.revision !== undefined && row.revision !== where.revision)
          )
            continue;
          state.storageMultipartCleanups.delete(key);
          count++;
        }
        return { count };
      },
    },
    storageFolder: {
      count: async ({ where }: { where?: Record<string, unknown> }) =>
        [...state.storageFolders.values()].filter((folder) => matchesFolder(folder, where)).length,
      findFirst: async ({ where }: { where?: Record<string, unknown> }) => {
        const folder = [...state.storageFolders.values()].find((folder) =>
          matchesFolder(folder, where),
        );
        return folder ? { ...folder } : null;
      },
      findMany: async ({ where, take }: { where?: Record<string, unknown>; take?: number } = {}) =>
        [...state.storageFolders.values()]
          .filter((folder) => matchesFolder(folder, where))
          .sort((a, b) => compareStrings(a.name, b.name) || compareStrings(a.id, b.id))
          .slice(0, take)
          .map((folder) => ({ ...folder })),
      create: async ({
        data,
      }: {
        data: { name: string; parentId: string | null; userId: string };
      }) => {
        const folder = { ...data, id: crypto.randomUUID(), createdAt: now(), updatedAt: now() };
        state.storageFolders.set(folder.id, folder);
        return { ...folder };
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: Record<string, unknown>;
        data: Partial<StorageFolderRecord>;
      }) => {
        let count = 0;
        for (const [id, folder] of state.storageFolders) {
          if (!matchesFolder(folder, where)) continue;
          state.storageFolders.set(id, { ...folder, ...data, updatedAt: now() });
          count++;
        }
        return { count };
      },
      deleteMany: async ({ where }: { where: Record<string, unknown> }) => {
        const ids = new Set(
          [...state.storageFolders.values()]
            .filter((folder) => matchesFolder(folder, where))
            .map((f) => f.id),
        );
        for (;;) {
          const children = [...state.storageFolders.values()].filter(
            (f) => f.parentId !== null && ids.has(f.parentId) && !ids.has(f.id),
          );
          if (!children.length) break;
          children.forEach((f) => ids.add(f.id));
        }
        for (const id of ids) state.storageFolders.delete(id);
        for (const file of state.files.values())
          if (file.folderId && ids.has(file.folderId)) file.folderId = null;
        return { count: ids.size };
      },
    },
    storageUpload: {
      create: async ({
        data,
      }: {
        data: Omit<StorageUploadRecord, "id" | "createdAt"> & {
          id?: string;
          createdAt?: Date;
        };
      }) => {
        const record: StorageUploadRecord = {
          completedFileId: null,
          abandonedAt: null,
          startState: "active",
          creationLeaseUntil: null,
          creationLeaseToken: null,
          completionState: "idle",
          reservationKind: "multipart",
          completionLeaseUntil: null,
          completionLeaseToken: null,
          completionAttempts: 0,
          completionLastError: null,
          completionInterventionAt: null,
          completionRetryNotBefore: null,
          unknownProbeNotBefore: null,
          unknownProbeLeaseToken: null,
          completionRevision: 0,
          cleanupLeaseUntil: null,
          cleanupLeaseToken: null,
          ...data,
          id: data.id ?? crypto.randomUUID(),
          createdAt: data.createdAt ?? now(),
        };
        if (state.storageUploads.has(record.id)) {
          throw Object.assign(new Error("Unique constraint failed on the fields: (`id`)"), {
            code: "P2002",
          });
        }
        state.storageUploads.set(record.id, record);
        return { ...record };
      },
      findFirst: async ({ where }: { where: StorageUploadWhere }) => {
        const found = [...state.storageUploads.values()].find((item) =>
          matchesStorageUploadWhere(item, where),
        );
        return found ? { ...found } : null;
      },
      findMany: async ({
        where,
        take,
        orderBy,
      }: {
        where?: StorageUploadWhere;
        orderBy?: Record<string, "asc" | "desc"> | Array<Record<string, "asc" | "desc">>;
        take?: number;
      } = {}) => {
        const rows = [...state.storageUploads.values()]
          .filter((item) => matchesStorageUploadWhere(item, where))
          .sort((left, right) => left.createdAt.getTime() - right.createdAt.getTime());
        if (orderBy) {
          const orders = Array.isArray(orderBy) ? orderBy : [orderBy];
          rows.sort((left, right) => {
            for (const order of orders) {
              const [field, direction] = Object.entries(order)[0];
              const lv = (left as unknown as Record<string, unknown>)[field];
              const rv = (right as unknown as Record<string, unknown>)[field];
              const lt =
                lv instanceof Date
                  ? lv.getTime()
                  : lv === null
                    ? Number.NEGATIVE_INFINITY
                    : Number(lv ?? 0);
              const rt =
                rv instanceof Date
                  ? rv.getTime()
                  : rv === null
                    ? Number.NEGATIVE_INFINITY
                    : Number(rv ?? 0);
              if (lt !== rt) return direction === "desc" ? rt - lt : lt - rt;
            }
            return 0;
          });
        }
        return (take ? rows.slice(0, take) : rows).map((item) => ({ ...item }));
      },
      count: async ({ where }: { where?: StorageUploadWhere } = {}) => {
        let total = 0;
        for (const item of state.storageUploads.values()) {
          if (matchesStorageUploadWhere(item, where)) total++;
        }
        return total;
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: StorageUploadWhere;
        data: Partial<StorageUploadRecord>;
      }) => {
        const matched = [...state.storageUploads.values()].filter((item) =>
          matchesStorageUploadWhere(item, where),
        );
        for (const item of matched) {
          const values = { ...data } as Record<string, unknown>;
          for (const [key, value] of Object.entries(values)) {
            if (value && typeof value === "object" && "increment" in value)
              values[key] =
                Number(item[key as keyof StorageUploadRecord] ?? 0) +
                Number((value as { increment: number }).increment);
          }
          state.storageUploads.set(item.id, { ...item, ...values });
        }
        return { count: matched.length };
      },
      deleteMany: async ({ where }: { where: StorageUploadWhere }) => {
        const removed = [...state.storageUploads.values()].filter((item) =>
          matchesStorageUploadWhere(item, where),
        );
        for (const item of removed) state.storageUploads.delete(item.id);
        return { count: removed.length };
      },
      aggregate: async ({ where }: { where?: StorageUploadWhere } = {}) => {
        let total = BigInt(0);
        for (const item of state.storageUploads.values()) {
          if (!matchesStorageUploadWhere(item, where)) continue;
          total += item.size;
        }
        return { _sum: { size: total } };
      },
    },
    file: {
      aggregate: async ({
        where,
      }: {
        where?: { userId?: string; aiJobResult?: null };
        _sum?: { size?: boolean };
      } = {}) => {
        let total = BigInt(0);
        for (const file of state.files.values()) {
          if (where?.userId && file.userId !== where.userId) continue;
          if (where?.aiJobResult === null && aiJobResultForFile(file.id)) continue;
          total += BigInt(file.size);
        }
        return { _sum: { size: total } };
      },
      create: async ({
        data,
      }: {
        data: {
          id?: string;
          objectKey: string;
          name: string;
          size: number;
          mimeType: string;
          userId: string;
          visibility: string;
          sha256?: string;
          folderId?: string | null;
        };
      }) => {
        const record: FileRecord = {
          id: data.id ?? crypto.randomUUID(),
          objectKey: data.objectKey,
          name: data.name,
          size: data.size,
          mimeType: data.mimeType,
          userId: data.userId,
          visibility: data.visibility,
          sha256: data.sha256 ?? null,
          folderId: data.folderId ?? null,
          createdAt: now(),
          updatedAt: now(),
        };
        state.files.set(record.id, record);
        return { ...record };
      },
      count: async ({ where }: { where?: FileWhere } = {}) => {
        let total = 0;
        for (const item of state.files.values()) {
          if (matchesFileWhere(item, where)) total++;
        }
        return total;
      },
      upsert: async ({
        where,
        create,
        update,
      }: {
        where: { id: string };
        create: Omit<FileRecord, "createdAt" | "updatedAt">;
        update: Partial<FileRecord>;
      }) => {
        const existing = state.files.get(where.id);
        const record: FileRecord = existing
          ? { ...existing, ...update, updatedAt: now() }
          : { ...create, createdAt: now(), updatedAt: now() };
        state.files.set(where.id, record);
        return { ...record };
      },
      findFirst: async ({
        where,
      }: {
        where: FileWhere & { objectKey?: string };
        select?: { id?: boolean; objectKey?: boolean };
      }) => {
        const file = [...state.files.values()].find(
          (item) =>
            matchesFileWhere(item, where) &&
            (!where.objectKey || item.objectKey === where.objectKey),
        );
        const aiJobResult = file ? aiJobResultForFile(file.id) : null;
        return file
          ? {
              ...file,
              Package: [],
              Profile: [],
              PackageScreenshot: [],
              Release: [],
              aiJobResult: aiJobResult ? { id: aiJobResult.id } : null,
            }
          : null;
      },
      findMany: async ({
        where,
        orderBy,
        skip,
        take,
      }: {
        where?: FileWhere;
        select?: Record<string, boolean>;
        orderBy?: Record<string, "asc" | "desc"> | Array<Record<string, "asc" | "desc">>;
        skip?: number;
        take?: number;
      }) => {
        const rows = [...state.files.values()].filter((file) => matchesFileWhere(file, where));
        if (orderBy) {
          const orders = Array.isArray(orderBy) ? orderBy : [orderBy];
          rows.sort((left, right) => {
            for (const order of orders) {
              const [field, direction] = Object.entries(order)[0];
              const lv = (left as unknown as Record<string, unknown>)[field];
              const rv = (right as unknown as Record<string, unknown>)[field];
              const compared =
                lv instanceof Date && rv instanceof Date
                  ? lv.getTime() - rv.getTime()
                  : typeof lv === "string" && typeof rv === "string"
                    ? compareStrings(lv, rv)
                    : Number(lv ?? 0) - Number(rv ?? 0);
              if (compared !== 0) return direction === "desc" ? -compared : compared;
            }
            return 0;
          });
        }
        const from = skip ?? 0;
        const to = take === undefined ? rows.length : from + take;
        return rows.slice(from, to).map((file) => ({ ...file }));
      },
      delete: async ({ where }: { where: { id: string } }) => {
        const file = state.files.get(where.id);
        if (!file) throw new Error("File not found");
        state.files.delete(where.id);
        for (const [jobId, job] of state.aiJobs) {
          if (job.resultFileId === where.id) {
            state.aiJobs.set(jobId, {
              ...job,
              resultFileId: null,
              updatedAt: now(),
            });
          }
        }
        return { ...file };
      },
      deleteMany: async ({ where }: { where: FileWhere }) => {
        let count = 0;
        for (const [id, file] of state.files) {
          if (matchesFileWhere(file, where)) {
            state.files.delete(id);
            for (const [jobId, job] of state.aiJobs) {
              if (job.resultFileId === id) {
                state.aiJobs.set(jobId, {
                  ...job,
                  resultFileId: null,
                  updatedAt: now(),
                });
              }
            }
            count++;
          }
        }
        return { count };
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: FileWhere;
        data: Partial<Pick<FileRecord, "name" | "visibility" | "folderId">>;
      }) => {
        let count = 0;
        for (const [id, file] of state.files) {
          if (matchesFileWhere(file, where)) {
            state.files.set(id, { ...file, ...data, updatedAt: now() });
            count++;
          }
        }
        return { count };
      },
    },
    settingsSyncDocument: {
      findMany: async ({
        where,
        select,
        orderBy,
      }: {
        where?: SettingsSyncDocumentWhere;
        select?: Record<string, boolean>;
        orderBy?: { name: "asc" | "desc" };
      } = {}) =>
        [...state.settingsSyncDocuments.values()]
          .filter((row) => matchesSettingsSyncDocumentWhere(row, where))
          .sort(
            (left, right) =>
              (orderBy?.name === "desc" ? -1 : 1) * compareStrings(left.name, right.name),
          )
          .map((row) => projectSelectedFields(row, { select })),
      findUnique: async ({
        where,
        select,
      }: {
        where: { userId_name: { userId: string; name: string } };
        select?: Record<string, boolean>;
      }) => {
        const { userId, name } = where.userId_name;
        const row = state.settingsSyncDocuments.get(`${userId}\0${name}`);
        return row ? projectSelectedFields(row, { select }) : null;
      },
      count: async ({ where }: { where?: SettingsSyncDocumentWhere } = {}) =>
        [...state.settingsSyncDocuments.values()].filter((row) =>
          matchesSettingsSyncDocumentWhere(row, where),
        ).length,
      create: async ({
        data,
        select,
      }: {
        data: Omit<
          SettingsSyncDocumentRecord,
          "createdAt" | "updatedAt" | "deviceName" | "clientVersion"
        > &
          Partial<
            Pick<
              SettingsSyncDocumentRecord,
              "createdAt" | "updatedAt" | "deviceName" | "clientVersion"
            >
          >;
        select?: Record<string, boolean>;
      }) => {
        const key = `${data.userId}\0${data.name}`;
        if (state.settingsSyncDocuments.has(key)) {
          throw Object.assign(
            new Error("Unique constraint failed on the fields: (`userId`,`name`)"),
            { code: "P2002" },
          );
        }
        const record: SettingsSyncDocumentRecord = {
          deviceName: null,
          clientVersion: null,
          ...data,
          createdAt: data.createdAt ?? now(),
          updatedAt: data.updatedAt ?? now(),
        };
        state.settingsSyncDocuments.set(key, record);
        return projectSelectedFields(record, { select });
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: SettingsSyncDocumentWhere;
        data: Partial<Omit<SettingsSyncDocumentRecord, "userId" | "name" | "revision">> & {
          revision?: number | { increment: number };
        };
      }) => {
        const { revision, ...fields } = data;
        let count = 0;
        for (const [key, row] of state.settingsSyncDocuments) {
          if (!matchesSettingsSyncDocumentWhere(row, where)) continue;
          state.settingsSyncDocuments.set(key, {
            ...row,
            ...fields,
            revision:
              revision === undefined
                ? row.revision
                : typeof revision === "number"
                  ? revision
                  : row.revision + revision.increment,
            updatedAt: fields.updatedAt ?? now(),
          });
          count++;
        }
        return { count };
      },
      deleteMany: async ({ where }: { where?: SettingsSyncDocumentWhere } = {}) => {
        let count = 0;
        for (const [key, row] of state.settingsSyncDocuments) {
          if (!matchesSettingsSyncDocumentWhere(row, where)) continue;
          state.settingsSyncDocuments.delete(key);
          count++;
        }
        return { count };
      },
    },
    remoteDevice: {
      findMany: async ({
        where,
        select,
      }: { where?: RemoteDeviceWhere; select?: Record<string, boolean> } = {}) =>
        [...state.remoteDevices.values()]
          .filter((row) => matchesRemoteDeviceWhere(row, where))
          .map((row) => projectSelectedFields(row, { select })),
      findUnique: async ({
        where,
        select,
      }: {
        where: { userId_fingerprint: { userId: string; fingerprint: string } };
        select?: Record<string, boolean>;
      }) => {
        const { userId, fingerprint } = where.userId_fingerprint;
        const row = state.remoteDevices.get(`${userId}\0${fingerprint}`);
        return row ? projectSelectedFields(row, { select }) : null;
      },
      create: async ({
        data,
        select,
      }: {
        data: Omit<RemoteDeviceRecord, "createdAt" | "lastSeenAt" | "customName"> &
          Partial<Pick<RemoteDeviceRecord, "createdAt" | "lastSeenAt" | "customName">>;
        select?: Record<string, boolean>;
      }) => {
        const key = `${data.userId}\0${data.fingerprint}`;
        if (state.remoteDevices.has(key)) {
          throw Object.assign(
            new Error("Unique constraint failed on the fields: (`userId`,`fingerprint`)"),
            { code: "P2002" },
          );
        }
        const record: RemoteDeviceRecord = {
          ...data,
          customName: data.customName ?? null,
          createdAt: data.createdAt ?? now(),
          lastSeenAt: data.lastSeenAt ?? now(),
        };
        state.remoteDevices.set(key, record);
        return projectSelectedFields(record, { select });
      },
      update: async ({
        where,
        data,
        select,
      }: {
        where: { userId_fingerprint: { userId: string; fingerprint: string } };
        data: Partial<Omit<RemoteDeviceRecord, "userId" | "fingerprint">>;
        select?: Record<string, boolean>;
      }) => {
        const { userId, fingerprint } = where.userId_fingerprint;
        const key = `${userId}\0${fingerprint}`;
        const row = state.remoteDevices.get(key);
        if (!row) throw Object.assign(new Error("Record to update not found."), { code: "P2025" });
        const record = { ...row, ...data };
        state.remoteDevices.set(key, record);
        return projectSelectedFields(record, { select });
      },
      deleteMany: async ({ where }: { where?: RemoteDeviceWhere } = {}) => {
        let count = 0;
        for (const [key, row] of state.remoteDevices) {
          if (!matchesRemoteDeviceWhere(row, where)) continue;
          state.remoteDevices.delete(key);
          count++;
        }
        return { count };
      },
    },
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
      let releaseTransaction!: () => void;
      const previousTransaction = transactionTail;
      transactionTail = new Promise<void>((resolve) => {
        releaseTransaction = resolve;
      });
      await previousTransaction;
      const before = snapshot();
      try {
        return await fn(prisma);
      } catch (err) {
        restore(before);
        throw err;
      } finally {
        releaseTransaction();
      }
    },
  };

  return { prisma, state };
}
