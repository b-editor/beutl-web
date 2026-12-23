-- The AI service is discontinued, and the next migration deletes its tables.
-- Stop here, with nothing deleted yet, while someone still holds something they
-- paid for or a job is still running.
--
-- This is a file of its own because it reads tables that the next migration
-- drops, and that migration has to stay re-runnable after it dropped them. A
-- CHECK constraint next to the DROPs is no guard: on CockroachDB 26.2 such a
-- migration failed on the CHECK with the tables already gone.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "Subscription"
    WHERE "planId" = 'pro' AND "status" NOT IN ('canceled', 'incomplete_expired')
  ) THEN
    RAISE EXCEPTION 'An AI Pro subscription is still live; cancel and settle it in Stripe first';
  END IF;

  IF EXISTS (
    SELECT 1 FROM "SubscriptionCheckoutAttempt"
    WHERE "planId" = 'pro' AND "expiresAt" > now()
  ) OR EXISTS (
    SELECT 1 FROM "StripeCheckoutCleanup"
    WHERE "kind" = 'pro' AND "status" <> 'completed'
  ) THEN
    RAISE EXCEPTION 'An AI Pro checkout is still open; let it expire or finish its cleanup first';
  END IF;

  IF EXISTS (SELECT 1 FROM "CreditAccount" WHERE "purchasedCredits" > 0) THEN
    RAISE EXCEPTION 'Someone still holds purchased AI credits; refund them first';
  END IF;

  IF EXISTS (
    SELECT 1 FROM "TopUpCheckoutAttempt"
    WHERE "status" NOT IN ('fulfilled', 'refunded', 'refund_not_required', 'expired')
  ) OR EXISTS (
    SELECT 1 FROM "TopUpDuplicateRefundAttempt" WHERE "status" <> 'refunded'
  ) OR EXISTS (
    SELECT 1 FROM "TopUpCheckoutResolution" WHERE "status" NOT IN ('resolved', 'terminal')
  ) THEN
    RAISE EXCEPTION 'An AI credit top-up or its refund is not settled yet';
  END IF;

  IF EXISTS (
    SELECT 1 FROM "AiJob" WHERE "status" IN ('queued', 'running', 'finalizing')
  ) THEN
    RAISE EXCEPTION 'An AI job is still running; let it finish or fail first';
  END IF;
END
$$;
