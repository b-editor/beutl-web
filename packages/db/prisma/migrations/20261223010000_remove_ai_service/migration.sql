-- The AI service is discontinued. Its jobs, models, settings, usage and credit
-- ledger, credit top-ups and the AI Pro plan go away. Pictures and videos it
-- made stay as ordinary private files of their account.
--
-- Apply this AFTER the Web and Admin releases that no longer read these tables
-- are deployed (docs/deployment.md): the releases before them read "AiJob" in
-- every storage quota check and fail once it is gone.
-- 20261223000000_require_settled_ai_billing has already refused to go on while
-- anyone still held something they paid for.
-- 前進のみ・再実行可能に書く。

-- 1. Transcripts and translations were kept for 30 days: the outbox deletes
--    their objects when they are due, but gives up on an object that a File
--    still owns. Retire those Files here so the deadline stays in force. One
--    that came due after the Workers were deployed has lost its outbox row that
--    way, so it gets a new one first.
INSERT INTO "AiStorageCleanup" ("objectKey", "state", "notBefore", "updatedAt")
SELECT "objectKey", 'cleanup', min("createdAt") + INTERVAL '30 days', now()
FROM "File"
WHERE "objectKey" LIKE 'ai/text/%'
GROUP BY "objectKey"
ON CONFLICT ("objectKey") DO NOTHING;
DELETE FROM "File" WHERE "objectKey" LIKE 'ai/text/%';

-- 2. "AiStorageCleanup" is the outbox of every stored object. It outlives the
--    AI jobs and keeps its name.
ALTER TABLE "AiStorageCleanup" SET (schema_locked = false);
ALTER TABLE "AiStorageCleanup" DROP CONSTRAINT IF EXISTS "AiStorageCleanup_aiJobId_fkey";
ALTER TABLE "AiStorageCleanup" DROP COLUMN IF EXISTS "aiJobId";
ALTER TABLE "AiStorageCleanup" SET (schema_locked = true);

-- 3. The tables that only the AI service used.
DROP TABLE IF EXISTS "CreditTransaction";
DROP TABLE IF EXISTS "StripeCreditReversal";
DROP TABLE IF EXISTS "CreditAccount";
DROP TABLE IF EXISTS "TopUpCheckoutResolution";
DROP TABLE IF EXISTS "TopUpDuplicateRefundAttempt";
DROP TABLE IF EXISTS "TopUpCheckoutAttempt";
DROP TABLE IF EXISTS "AiRemoteJobCleanup";
DROP TABLE IF EXISTS "AiJob";
DROP TABLE IF EXISTS "AiOperationModel";
DROP TABLE IF EXISTS "AiSetting";

-- 4. The AI Pro plan. Stripe keeps the invoices of past subscriptions.
DELETE FROM "SubscriptionGrant" WHERE "planId" = 'pro';
DELETE FROM "SubscriptionCheckoutAttempt" WHERE "planId" = 'pro';
DELETE FROM "StripeCheckoutCleanup" WHERE "kind" = 'pro';
DELETE FROM "SubscriptionEntitlementHold"
WHERE "stripeSubscriptionId" IN (
  SELECT "stripeSubscriptionId" FROM "Subscription" WHERE "planId" = 'pro'
);
DELETE FROM "Subscription" WHERE "planId" = 'pro';
DELETE FROM "BillingOffer" WHERE "kind" IN ('pro', 'top_up');

-- 5. Only subscription plans are sold now, and every row names its plan.
ALTER TABLE "BillingOffer" SET (schema_locked = false);
ALTER TABLE "BillingOffer" DROP CONSTRAINT IF EXISTS "BillingOffer_kind_check";
ALTER TABLE "BillingOffer" ADD CONSTRAINT IF NOT EXISTS "BillingOffer_kind_check"
    CHECK ("kind" IN ('storage'));
ALTER TABLE "BillingOffer" DROP CONSTRAINT IF EXISTS "BillingOffer_terms_check";
ALTER TABLE "BillingOffer" DROP COLUMN IF EXISTS "creditAmount";
ALTER TABLE "BillingOffer" ADD CONSTRAINT IF NOT EXISTS "BillingOffer_terms_check"
    CHECK (
        "recurringInterval" IS NOT NULL
        AND "recurringInterval" = 'month'
        AND "recurringIntervalCount" IS NOT NULL
        AND "recurringIntervalCount" = 1
    );
ALTER TABLE "BillingOffer" SET (schema_locked = true);

ALTER TABLE "StripeCheckoutCleanup" SET (schema_locked = false);
ALTER TABLE "StripeCheckoutCleanup" DROP CONSTRAINT IF EXISTS "StripeCheckoutCleanup_kind_check";
ALTER TABLE "StripeCheckoutCleanup" ADD CONSTRAINT IF NOT EXISTS "StripeCheckoutCleanup_kind_check"
    CHECK ("kind" IN ('package', 'storage'));
ALTER TABLE "StripeCheckoutCleanup" SET (schema_locked = true);

ALTER TABLE "SubscriptionCheckoutAttempt" SET (schema_locked = false);
ALTER TABLE "SubscriptionCheckoutAttempt" ALTER COLUMN "planId" DROP DEFAULT;
ALTER TABLE "SubscriptionCheckoutAttempt" SET (schema_locked = true);
