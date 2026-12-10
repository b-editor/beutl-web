import semver from "semver";

/**
 * Whether `range` is a NuGet version range: an optional "(" or "[", a lower bound, one comma, an upper bound and an
 * optional ")" or "]", where each bound is empty or a SemVer version. It is read in one pass: the regular expression
 * it replaces backtracked for seconds on a long run of spaces with no comma.
 */
export function isValidNuGetVersionRange(range: string): boolean {
  let rest = range.trim();
  if (rest.startsWith("(") || rest.startsWith("[")) rest = rest.slice(1);
  if (rest.endsWith(")") || rest.endsWith("]")) rest = rest.slice(0, -1);

  const comma = rest.indexOf(",");
  if (comma < 0) return false;
  const lower = rest.slice(0, comma);
  const upper = rest.slice(comma + 1);
  // No second comma, and no bracket inside the upper bound.
  if (/[,)\]]/u.test(upper)) return false;

  return isEmptyOrSemVer(lower.trim()) && isEmptyOrSemVer(upper.trim());
}

function isEmptyOrSemVer(version: string): boolean {
  return version === "" || semver.valid(version) !== null;
}
