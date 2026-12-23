"use server";

import { throwIfUnauth } from "@/lib/auth-guard";
import { createOrRetrieveOwnedCustomerId } from "@/lib/stripe/customer";
import { createStripe } from "@/lib/stripe/config";
import { getSafeBillingPortalConfigurationId } from "@/lib/stripe/subscription-checkout";
import { redirect } from "next/navigation";
import type { Route } from "next";

// Deep-link into the portal's payment method update flow. The flow is fixed on
// the server rather than chosen by a form field.
export async function createPaymentMethodPortalLink(): Promise<void> {
  const session = await throwIfUnauth();
  const customerId = await createOrRetrieveOwnedCustomerId({
    email: session.user.email as string,
    userId: session.user.id,
  });
  const stripe = createStripe();
  const configuration = await getSafeBillingPortalConfigurationId(stripe, {
    requirePaymentMethodUpdate: true,
  });
  const returnUrl = `${process.env.PUBLIC_ORIGIN || "https://beutl.beditor.net"}/dashboard/account/billing?portal=returned`;
  const portal = await stripe.billingPortal.sessions.create({
    customer: customerId,
    configuration,
    flow_data: {
      type: "payment_method_update",
      after_completion: {
        type: "redirect",
        redirect: { return_url: returnUrl },
      },
    },
    return_url: returnUrl,
  });

  redirect(portal.url as Route);
}
