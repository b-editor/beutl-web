"use client";

import { type ReactNode, createContext, use, useCallback, useEffect, useRef } from "react";
import { cn } from "@beutl/core";
import { clamp, easeOut, progress } from "./math";
import styles from "./film-stage.module.css";

/** Where the stage stays in the window while the page scrolls. The style sheet has the same condition. */
const PINNED = "(min-width: 821px) and (prefers-reduced-motion: no-preference)";
const STILL = "(prefers-reduced-motion: reduce)";

/** A part of the scroll through the stage, from 0 to 1. */
export type Range = readonly [from: number, to: number];
/**
 * How something comes: from an edge of the stage, turning to the reader, in the
 * direction of reading, as text, or as the darker ground for all of them.
 */
export type Way = "below" | "right" | "spring" | "turn" | "sweep" | "text" | "shade";

/** `size` changes with the size of the stage, and with nothing else. */
type Listener = (scrolled: number, pinned: boolean, size: number) => void;
const Scroll = createContext<((listener: Listener) => () => void) | null>(null);

/** How a spring arrives: past its goal, and back. */
const spring = (t: number) => (t >= 1 ? 1 : 1 - Math.exp(-5.2 * t) * Math.cos(7.6 * t));

/**
 * A film that fills the window and stays there while the page scrolls, and what
 * comes in over it. On a phone the film scrolls with the page, and the rest follows
 * below it, the first part of it over the lower edge of the film.
 */
export default function FilmStage({
  film,
  length,
  className,
  children,
}: {
  film: ReactNode;
  /** How far the page scrolls while the film stays, in hundredths of the window. */
  length: number;
  className?: string;
  children: ReactNode;
}) {
  const track = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const listeners = useRef(new Set<Listener>());
  const request = useRef(() => {});

  const subscribe = useCallback((listener: Listener) => {
    listeners.current.add(listener);
    request.current();
    return () => void listeners.current.delete(listener);
  }, []);

  useEffect(() => {
    const [outer, view] = [track.current, stage.current];
    if (!outer || !view) return;
    const pins = window.matchMedia(PINNED);
    const still = window.matchMedia(STILL);
    let frame = 0;
    let sizes = 0;

    const draw = () => {
      frame = 0;
      const top = outer.getBoundingClientRect().top;
      const pinned = pins.matches;
      const scrolled = pinned
        ? (view.getBoundingClientRect().top - top) / (outer.offsetHeight - view.offsetHeight)
        : progress(top, innerHeight * 0.8, 60);
      for (const listener of listeners.current)
        listener(still.matches ? 1 : scrolled, pinned, sizes);
    };
    request.current = () => {
      if (!frame) frame = requestAnimationFrame(draw);
    };
    const ask = () => request.current();
    // Nothing of it is seen, and nothing has to be drawn, while it is far away.
    const near = new IntersectionObserver(
      ([entry]) => {
        window.removeEventListener("scroll", ask);
        if (entry.isIntersecting) window.addEventListener("scroll", ask, { passive: true });
        ask();
      },
      { rootMargin: "50% 0px" },
    );
    near.observe(outer);
    const size = new ResizeObserver(() => {
      sizes++;
      ask();
    });
    size.observe(view);
    return () => {
      near.disconnect();
      size.disconnect();
      window.removeEventListener("scroll", ask);
      cancelAnimationFrame(frame);
      request.current = () => {};
    };
  }, []);

  return (
    <Scroll value={subscribe}>
      <div
        ref={track}
        className={cn(styles.track, className)}
        style={{ "--length": `${length}svh` } as React.CSSProperties}
      >
        <div ref={stage} className={styles.stage}>
          <div className={styles.film}>{film}</div>
          {children}
        </div>
      </div>
    </Scroll>
  );
}

/** Calls back with how far the page has scrolled through the stage around it. */
export function useStageScroll(onScroll: Listener) {
  const subscribe = use(Scroll);
  const callback = useRef(onScroll);
  useEffect(() => {
    callback.current = onScroll;
  });
  useEffect(() => subscribe?.((...scroll) => callback.current(...scroll)), [subscribe]);
}

/** Something that comes in over the film while the page scrolls, and can go again. */
export function Enter({
  way,
  at,
  until,
  className,
  children,
}: {
  way: Way;
  at: Range;
  until?: Range;
  className?: string;
  children?: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  /** How far it is from its place to the edges that things come from. */
  const away = useRef({ size: -1, right: 0, below: 0, lift: 0 });

  useStageScroll((scrolled, pinned, size) => {
    const { current: element } = root;
    if (!element) return;
    const { style } = element;
    if (window.matchMedia(STILL).matches) {
      element.removeAttribute("style");
      element.removeAttribute("data-away");
      return;
    }
    if (!pinned) {
      element.removeAttribute("data-away");
      if (way === "shade" || way === "sweep") {
        // They belong to the film.
        if (way === "sweep") sweep(style, scrolled, "bottom");
        else style.opacity = String(scrolled);
        return;
      }
      // Each part comes when it is reached. Its own shift does not count.
      const shift = Number(element.dataset.shift ?? 0);
      const top = element.getBoundingClientRect().top - shift;
      const t = easeOut(progress(top, innerHeight * 0.98, innerHeight * 0.62));
      element.dataset.shift = String((1 - t) * 56);
      style.transform = `translateY(${(1 - t) * 56}px)`;
      style.opacity = String(clamp(t * 1.4));
      return;
    }

    if (away.current.size !== size) away.current = { size, ...distances(element) };
    const { right, below, lift } = away.current;
    const come = progress(scrolled, ...at);
    const gone = until ? progress(scrolled, ...until) : 0;
    const left = 1 - easeOut(come);
    const up = gone * lift;
    // Not seen, but still there for a screen reader, and for a search in the page.
    element.toggleAttribute("data-away", come === 0 || gone === 1);
    style.opacity = String(
      way === "text" || way === "shade" || way === "turn" ? (1 - left) * (1 - gone) : 1 - gone,
    );
    if (way === "below") style.transform = `translateY(${left * below - up}px)`;
    if (way === "spring") style.transform = `translateY(${(1 - spring(come)) * below - up}px)`;
    if (way === "right") style.transform = `translateX(${left * right}px)`;
    if (way === "text") style.transform = `translateY(${left * 28 - up}px)`;
    if (way === "sweep") sweep(style, come, "right");
    if (way === "turn")
      style.transform = `perspective(1400px) translateX(${left * -30}%) rotateY(${left * 72}deg)`;
  });

  return (
    <div ref={root} className={className}>
      {children}
    </div>
  );
}

/** From the place of an element in the layout, which transforms do not change. */
function distances(element: HTMLElement) {
  let [x, y] = [0, 0];
  let part: HTMLElement | null = element;
  while (part && !part.classList.contains(styles.stage)) {
    x += part.offsetLeft;
    y += part.offsetTop;
    part = part.offsetParent as HTMLElement | null;
  }
  const { offsetWidth = 0, offsetHeight = 0 } = part ?? {};
  return { right: offsetWidth - x, below: offsetHeight - y, lift: 0.12 * offsetHeight };
}

/** Uncovers something from one side, with a soft edge. */
function sweep(style: CSSStyleDeclaration, t: number, to: "right" | "bottom") {
  const edge = t * 125;
  const mask = t >= 1 ? "" : `linear-gradient(to ${to}, #000 ${edge - 25}%, transparent ${edge}%)`;
  style.setProperty("mask-image", mask);
  style.setProperty("-webkit-mask-image", mask);
}
