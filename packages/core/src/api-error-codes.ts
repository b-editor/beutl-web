// The wire `error_code` is always the string key, never an index; array order
// carries no protocol meaning.
export const errorCodes = [
  "unknown",

  // 認証
  "authenticationIsRequired",
  "doNotHavePermissions",

  // パッケージ
  "packageNotFound",
  "packageNotFoundById",
  "packageIsPrivate",
  // A package file sent to be published could not be read as one.
  "invalidPackageFile",
  // The version of a package file sent to be published exists, or existed and was deleted.
  "releaseVersionAlreadyExists",
  "storageQuotaExceeded",
  // A new project's ID belongs to another package, or was published before and stays reserved.
  "packageNameUnavailable",

  // ユーザー
  "userNotFound",
  "userNotFoundById",

  // 検証
  "invalidPackageName",
  "invalidAssetName",
  "invalidLocaleId",
  "invalidReleaseVersion",
  "invalidRefreshToken",
  "invalidRequestBody",
  "assetMustHaveAtLeastOneHashValue",
  "invalidVersionFormat",
  // An uploaded icon or screenshot is not a PNG, JPEG, WebP or GIF image, judged by its bytes.
  "invalidImageFile",

  // パッケージリソース
  "packageResourceNotFound",
  "packageResourceHasAlreadyBeenAdded",

  // リリース
  "releaseNotFound",
  "releaseNotFoundById",
  "cannotPublishAReleaseThatDoesNotHaveAnAsset",

  // リリースリソース
  "releaseResourceNotFound",
  "releaseResourceHasAlreadyBeenAdded",

  // アセット
  "assetNotFound",
  "assetNotFoundById",
  "rawAssetNotFound",
  "noFilesDataInTheRequest",
  "fileIsTooLarge",
  "virtualAssetCannotBeDownloaded",
  "cannotDeleteReleaseAssets",

  // Storage
  "invalidStorageQuery",
  "invalidStorageCursor",
  "storageFileNotFound",
  "storageFolderNotFound",
  "storageFileInUse",
  "storageFolderInUse",
  "storageInvalidMove",
  "storageFolderNotEmpty",

  // Feedback
  "feedbackRateLimited",

  // Settings sync
  "settingsSyncConflict",
  "settingsSyncDocumentNotFound",
  "settingsSyncDocumentTooLarge",
  "settingsSyncDocumentLimitReached",

  // Remote control
  "remoteDeviceNotFound",

  // The AI service, which is discontinued
  "aiServiceDiscontinued",
] as const;

export type ApiErrorCode = (typeof errorCodes)[number];
