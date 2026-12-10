import type { Route } from "next";

type Localized<P extends string> = P extends "/" ? "/en" : `/en${P}`;

/**
 * A page path without its `/[lang]` segment, such as "/dashboard/account/billing".
 * The locale proxy serves it in the default language or redirects to the
 * negotiated one, so it is a working URL, but typedRoutes only knows the
 * `/[lang]/...` form. The path is checked as if it had a language segment and
 * returned unchanged.
 */
export function unlocalizedRoute<const P extends string>(
  path: P & (Localized<P> extends Route<Localized<P>> ? unknown : never),
): Route {
  return path as Route;
}
