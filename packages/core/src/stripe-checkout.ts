export function allowsStripePromotionCodes(params: unknown): boolean {
  let value = params;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      // Params that are not JSON do not allow promotion codes.
      return false;
    }
  }
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    (value as { allow_promotion_codes?: unknown }).allow_promotion_codes === true
  );
}
