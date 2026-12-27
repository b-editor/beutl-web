// @beutl/core: Next.js/Cloudflare に依存しない純粋ロジックの共有パッケージ。
// デスクトップ API (v1/v2/v3) と Web UI の両方から参照される。
export { errorCodes } from "./api-error-codes";
export type { ApiErrorCode } from "./api-error-codes";
export { selectPricing } from "./pricing";
export {
  isStripeChargeAlreadyRefundedError,
  isStripeInvalidRequestError,
  isStripeResourceMissingError,
} from "./stripe-errors";
export { formatAmount, isZeroDecimalCurrency } from "./currency-formatter";
export { toLocaleTag, formatDate, formatDateTime } from "./locale";
export { getRelativeTimeDifference } from "./relative-time";
export { isValidNuGetVersionRange } from "./nuget-version-range";
export { nugetTrustedWorkflowExample, parseNugetTrustedWorkflow } from "./nuget-trusted-publisher";
export type { NugetTrustedWorkflow } from "./nuget-trusted-publisher";
export { trustedClientAddress } from "./client-address";
export { randomString, randomUuid, createHash } from "./create-hash";
export { cn, formatBytes } from "./utils";
export { profileDisplayName } from "./profile";
export {
  STORAGE_FREE_FILE_COUNT_LIMIT,
  STORAGE_FREE_QUOTA_BYTES,
  STORAGE_MAX_FILE_BYTES,
  STORAGE_MAX_PROXIED_FILE_BYTES,
  STORAGE_MULTIPART_MAX_PARTS,
  STORAGE_PAID_FILE_COUNT_LIMIT,
  STORAGE_UPLOAD_ETAG_MAX_LENGTH,
  STORAGE_UPLOAD_FINISH_BODY_BYTES,
  STORAGE_UPLOAD_MAX_PART_BYTES,
  STORAGE_UPLOAD_PART_BYTES,
  STORAGE_UPLOAD_PROXIED_PART_BYTES,
  STORAGE_FILE_NAME_MAX_LENGTH,
} from "./storage-quota";
export {
  ARCHIVE_MIME_TYPES,
  DOCUMENT_MIME_TYPES,
  FILE_KINDS,
  fileKind,
  isFileKind,
  mimeTypeFromFileName,
  normalizeMimeType,
} from "./storage-file-kind";
export type { FileKind } from "./storage-file-kind";
export {
  DEFAULT_STORAGE_LISTING,
  STORAGE_LIST_PAGE_SIZE,
  STORAGE_LIST_SORT_FIELDS,
  STORAGE_LIST_VISIBILITIES,
  parseStorageListingParams,
  sortDefaultsDescending,
  storageListingSearch,
  storageListingSearching,
} from "./storage-listing";
export type {
  StorageListSortField,
  StorageListVisibility,
  StorageListingParams,
} from "./storage-listing";
export {
  STORAGE_PLAN,
  STORAGE_PLAN_TIERS,
  STORAGE_TIER_IDS,
  isStorageTierId,
  storageQuotaFor,
  storageTierOf,
} from "./storage-plan";
export type { StorageQuota, StorageTier, StorageTierId } from "./storage-plan";
export {
  SUBSCRIPTION_PLAN_IDS,
  SUBSCRIPTION_PLANS,
  activeSubscriptionTierOf,
  effectiveSubscriptionEnd,
  isActiveSubscription,
  isSubscriptionPlanId,
  isSubscriptionTier,
  subscriptionPlanOf,
  subscriptionPlanOfOfferKind,
} from "./subscription-plans";
export type {
  SubscriptionPlanDefinition,
  SubscriptionPlanId,
  SubscriptionState,
} from "./subscription-plans";
export {
  SUBSCRIPTION_GRANT_MAX_YEARS,
  SUBSCRIPTION_GRANT_MONTH_OPTIONS,
  SUBSCRIPTION_GRANT_REASON_MAX_LENGTH,
  addUtcMonths,
  subscriptionGrantPeriodAt,
  subscriptionGrantStatus,
  subscriptionStateOfGrant,
} from "./subscription-grant";
export type {
  SubscriptionGrantState,
  SubscriptionGrantStatus,
  SubscriptionGrantTerm,
} from "./subscription-grant";
export type { ActionResult } from "./action-result";
export {
  isAllowedContinueUrlHost,
  isAllowedNativeAuthContinueUrl,
  nativeAuthCallbackUrl,
  resolveNativeAuthContinueTarget,
} from "./native-auth";
export { resolveSafeRedirectPath } from "./safe-redirect";
export { isAdmin } from "./admin-guard";
export { resolveContentAccess } from "./content-access";
export type { ContentAccessFile, ContentAccessResult } from "./content-access";
export {
  MATERIAL_TAG,
  TEMPLATE_TAG,
  RESERVED_PACKAGE_TAGS,
  PACKAGE_TYPES,
  PACKAGE_TYPE_FILTERS,
  isReservedPackageTag,
  isPackageType,
  isPackageTypeFilter,
  getPackageType,
  visiblePackageTags,
  applyPackageType,
  packageTypeWhere,
} from "./package-type";
export type { ReservedPackageTag, PackageType, PackageTypeFilter } from "./package-type";
export {
  PACKAGE_NAME_PATTERN,
  PACKAGE_NAME_MIN_LENGTH,
  PACKAGE_NAME_MAX_LENGTH,
  PACKAGE_DISPLAY_NAME_MAX_LENGTH,
  PACKAGE_TAG_MAX_COUNT,
  PACKAGE_TAG_MAX_LENGTH,
  PACKAGE_SHORT_DESCRIPTION_MAX_LENGTH,
  PACKAGE_DESCRIPTION_MAX_LENGTH,
  PACKAGE_SCREENSHOT_MAX_COUNT,
  RELEASE_TITLE_MAX_LENGTH,
  RELEASE_DESCRIPTION_MAX_LENGTH,
  isValidPackageName,
  isValidReleaseTargetVersion,
} from "./developer-package";
export {
  PACKAGE_IMAGE_TYPES,
  PACKAGE_IMAGE_EXTENSIONS,
  sniffPackageImageType,
} from "./package-image";
export type { PackageImageType } from "./package-image";
export {
  buildNuspec,
  buildNupkg,
  sanitizePayloadPath,
  materialReferenceUri,
  rewriteTemplateReferences,
} from "./nupkg";
export type { NupkgFile, NupkgOptions } from "./nupkg";
export { createNupkgStream } from "./nupkg-stream";
export type { NupkgStreamFile } from "./nupkg-stream";
export { blobStream } from "./blob-stream";
export * from "./request-body-limit";
export { allowsStripePromotionCodes } from "./stripe-checkout";
export * from "./storage-management";
export * from "./git-repositories";
export * from "./byte-range";
export * from "./nuget";
export * from "./localization";
export * from "./settings-sync";
export * from "./settings-sync-documents";

export * from "./native-oauth";
