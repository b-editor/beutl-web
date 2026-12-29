"use client";

import { type RefObject, useEffect, useState } from "react";
import { claimScreen, watchVisiblePixels } from "./one-film-at-a-time";

/** How much of a film has to be on screen before it plays. */
const VISIBLE = 0.15;

/**
 * "auto" follows prefers-reduced-motion. The other two are the reader's own
 * choice, made with a control, and stand until the next one.
 */
export type Playback = "auto" | "play" | "pause";

/**
 * Plays a film while it is on screen. The page has nine of them, so none is
 * fetched before it is reached, and none is decoded once it has been passed.
 *
 * It is started from script rather than with the autoplay attribute, so that the
 * poster stays up whenever the film does not run: under prefers-reduced-motion,
 * or when the browser refuses.
 */
export function useAmbientVideo(
  ref: RefObject<HTMLVideoElement | null>,
  playback: Playback = "auto",
  /** What shows the film, when that is more than its picture. */
  shownBy: RefObject<Element | null> = ref,
) {
  useEffect(() => {
    const video = ref.current;
    if (!video) return;

    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let visible = 0;
    let part = 0;
    const sync = () => {
      const allowed = playback === "auto" ? !motion.matches : playback === "play";
      claimScreen(video, allowed ? visible : 0, { ratio: part });
    };
    const stopWatching = watchVisiblePixels(shownBy.current ?? video, (pixels, ratio) => {
      // Something that is larger than the window never shows much of itself.
      visible = ratio >= VISIBLE || pixels > (innerWidth * innerHeight) / 3 ? pixels : 0;
      part = ratio;
      sync();
    });
    motion.addEventListener("change", sync);

    return () => {
      stopWatching();
      motion.removeEventListener("change", sync);
      claimScreen(video, 0);
    };
  }, [ref, playback, shownBy]);
}

/**
 * True once the element is within a screen of being visible. A poster has no
 * loading="lazy", so it is given to the video only then.
 */
export function useNear(ref: RefObject<Element | null>): boolean {
  const [near, setNear] = useState(false);

  useEffect(() => {
    if (!ref.current) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        setNear(true);
      },
      { rootMargin: "100% 0px" },
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [ref]);

  return near;
}
