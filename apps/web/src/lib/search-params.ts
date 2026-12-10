// Next.js passes a query key that appears more than once as an array
// (?q=a&q=b). Pages that expect one value read the first, as the admin pages
// and resolveSafeRedirectPath do.
export function firstSearchParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}
