"use client";

import { type RefObject, useEffect } from "react";

/**
 * Runs `frame` on every animation frame while `ref` is on screen, passing the
 * seconds of animation shown so far and since the previous frame.
 *
 * Nothing runs under prefers-reduced-motion, and the preference is followed
 * live: turning it on mid-loop stops the loop, turning it off resumes it. The
 * loop also stops while the element is scrolled away, which keeps several
 * always-on mocks from burning frames off screen.
 */
export function useAmbientMotion(
  ref: RefObject<Element | null>,
  frame: (time: number, delta: number) => void,
) {
  useEffect(() => {
    const element = ref.current;
    if (!element) return;

    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let visible = false;
    let handle = 0;
    /** Timestamp of the previous frame, or null right after (re)starting. */
    let previous: number | null = null;
    /** Seconds of animation actually shown. It advances by each frame's
     * delta, capped, so time spent in a background tab (where frames are
     * suspended but timestamps keep moving) or scrolled away is not counted. */
    let time = 0;

    const stop = () => {
      cancelAnimationFrame(handle);
      handle = 0;
    };

    const tick = (now: number) => {
      const delta = previous === null ? 0 : Math.min(0.1, (now - previous) / 1000);
      previous = now;
      time += delta;
      frame(time, delta);
      handle = requestAnimationFrame(tick);
    };

    const sync = () => {
      if (visible && !motion.matches) {
        if (!handle) {
          previous = null;
          handle = requestAnimationFrame(tick);
        }
      } else {
        stop();
      }
    };

    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      sync();
    });
    observer.observe(element);
    motion.addEventListener("change", sync);
    sync();

    return () => {
      observer.disconnect();
      motion.removeEventListener("change", sync);
      stop();
    };
    // `frame` is expected to be stable for the life of the component; the mocks
    // define it over refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref]);
}
