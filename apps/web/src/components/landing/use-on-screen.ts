"use client";

import { type RefObject, useEffect, useRef } from "react";
import { type FilmName, filmElement } from "./films";
import { claimScreen, watchVisiblePixels } from "./one-film-at-a-time";
import { useReducedMotion } from "./use-reduced-motion";

/**
 * Calls back for every frame while the element is on screen, with the seconds since
 * the last one. Never under prefers-reduced-motion, nor while a stage has it away.
 */
export function useOnScreen(
  ref: RefObject<Element | null>,
  onFrame: (seconds: number) => void,
  /** How much of it has to be visible. */
  threshold = 0.2,
) {
  const callback = useRef(onFrame);
  useEffect(() => {
    callback.current = onFrame;
  });
  const still = useReducedMotion();

  useEffect(() => {
    if (!ref.current || still) return;
    let frame = 0;
    let last = 0;
    const loop = (now: number) => {
      // After a pause of the page the motion goes on where it was.
      if (!ref.current?.closest("[data-away]")) {
        callback.current(Math.min(0.1, (now - last) / 1000));
      }
      last = now;
      frame = requestAnimationFrame(loop);
    };
    const observer = new IntersectionObserver(
      (entries) => {
        cancelAnimationFrame(frame);
        if (!entries[entries.length - 1].isIntersecting) return;
        last = performance.now();
        frame = requestAnimationFrame(loop);
      },
      { threshold },
    );
    observer.observe(ref.current);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [ref, still, threshold]);
}

/** Calls back once, when the element is about to come on screen. */
export function useApproach(ref: RefObject<Element | null>, onNear: (signal: AbortSignal) => void) {
  const callback = useRef(onNear);
  useEffect(() => {
    callback.current = onNear;
  });

  useEffect(() => {
    if (!ref.current) return;
    const abort = new AbortController();
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        callback.current(abort.signal);
      },
      { rootMargin: "60% 0px" },
    );
    observer.observe(ref.current);
    return () => {
      abort.abort();
      observer.disconnect();
    };
  }, [ref]);
}

/** Keeps a film of the page playing while something that moves with it is on screen. */
export function useFollowing(
  ref: RefObject<Element | null>,
  film: FilmName | undefined,
  /** It shows the picture of the film as well. */
  picture = false,
) {
  const still = useReducedMotion();

  useEffect(() => {
    const { current: follower } = ref;
    const video = film && filmElement(film);
    if (!follower || !video || still) return;
    const stop = watchVisiblePixels(follower, (pixels, ratio) =>
      claimScreen(video, pixels, { on: follower, ratio, panel: !picture }),
    );
    return () => {
      stop();
      claimScreen(video, 0, { on: follower });
    };
  }, [ref, film, still, picture]);
}
