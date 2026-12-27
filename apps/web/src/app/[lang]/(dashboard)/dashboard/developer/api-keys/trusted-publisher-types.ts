export type TrustedPublisherSettings = {
  repository: string;
  workflow: string;
  environment: string;
  packageIds: string;
};

export type TrustedPublisherSummary = {
  id: string;
  repository: string;
  workflow: string;
  environment: string | null;
  /** Empty for all packages of the account. */
  packageIds: string[];
  /** Set until the first publication confirms a repository that is not public. */
  confirmation: { deadline: string; expired: boolean } | null;
  lastUsedAt: string | null;
};
