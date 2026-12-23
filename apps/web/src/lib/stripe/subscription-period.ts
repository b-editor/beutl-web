import type Stripe from "stripe";

type VersionedSubscription = Stripe.Subscription & {
  current_period_start?: number | null;
  current_period_end?: number | null;
};

// Depending on the API version Stripe reports the billing period on the
// subscription's item or on the subscription itself.
export function getSubscriptionPeriod(subscription: VersionedSubscription) {
  const item = subscription.items.data[0];
  const start = item?.current_period_start ?? subscription.current_period_start;
  const end = item?.current_period_end ?? subscription.current_period_end;
  return {
    currentPeriodStart: start ? new Date(start * 1000) : null,
    currentPeriodEnd: end ? new Date(end * 1000) : null,
  };
}
