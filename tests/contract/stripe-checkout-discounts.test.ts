import { describe, expect, it } from "vite-plus/test";
import { allowsStripePromotionCodes } from "@beutl/core";

describe("Stripe Checkout promotion codes", () => {
  it("reads the durable Checkout parameter without trusting malformed JSON", () => {
    expect(allowsStripePromotionCodes({ allow_promotion_codes: true })).toBe(true);
    expect(allowsStripePromotionCodes('{"allow_promotion_codes":true}')).toBe(true);
    expect(allowsStripePromotionCodes({ allow_promotion_codes: false })).toBe(false);
    expect(allowsStripePromotionCodes("not-json")).toBe(false);
  });
});
