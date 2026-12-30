"use client";

import { useCallback, useSyncExternalStore } from "react";

/** Follows a media query while the page is open. On the server it does not match. */
export function useMedia(media: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const query = window.matchMedia(media);
      query.addEventListener("change", onChange);
      return () => query.removeEventListener("change", onChange);
    },
    [media],
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(media).matches,
    () => false,
  );
}

/** Follows the preference while the page is open. The server renders the moving version. */
export const useReducedMotion = () => useMedia("(prefers-reduced-motion: reduce)");
