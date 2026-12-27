import semver from "semver";
import { isValidNuGetVersionRange } from "./nuget-version-range";

// The rules a developer project and its releases follow. The developer dashboard's forms and the owner API
// (/api/v3/developer/packages) both read them from here, so the two cannot accept different things.

/**
 * A package ID: letters, digits and underscores, in parts joined by single periods or hyphens. An underscore is a
 * word character, so it needs no place among the separators; listing it there too made the pattern backtrack
 * exponentially on a run of underscores followed by an invalid character.
 */
export const PACKAGE_NAME_PATTERN = /^\w+(?:[.-]\w+)*$/u;
export const PACKAGE_NAME_MIN_LENGTH = 3;
export const PACKAGE_NAME_MAX_LENGTH = 50;

export const PACKAGE_DISPLAY_NAME_MAX_LENGTH = 50;
/** Every store listing returns the tags of every package. */
export const PACKAGE_TAG_MAX_COUNT = 50;
export const PACKAGE_TAG_MAX_LENGTH = 100;
export const PACKAGE_SHORT_DESCRIPTION_MAX_LENGTH = 200;
export const PACKAGE_DESCRIPTION_MAX_LENGTH = 1000;
export const PACKAGE_SCREENSHOT_MAX_COUNT = 20;
export const RELEASE_TITLE_MAX_LENGTH = 50;
export const RELEASE_DESCRIPTION_MAX_LENGTH = 1000;

export function isValidPackageName(name: string): boolean {
  return (
    name.length >= PACKAGE_NAME_MIN_LENGTH &&
    name.length <= PACKAGE_NAME_MAX_LENGTH &&
    PACKAGE_NAME_PATTERN.test(name)
  );
}

/** The Beutl versions a release runs on: a SemVer version, a NuGet version range, or empty for none. */
export function isValidReleaseTargetVersion(value: string): boolean {
  return value === "" || semver.valid(value) !== null || isValidNuGetVersionRange(value);
}
