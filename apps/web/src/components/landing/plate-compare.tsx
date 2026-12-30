"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@beutl/core";
import { filmSize, filmSources, landingAsset } from "./films";
import { useStageScroll } from "./film-stage";
import { mix, progress, smooth } from "./math";
import { claimScreen, watchVisiblePixels } from "./one-film-at-a-time";
import { RANGE_SURFACE } from "./range-surface";
import { useReducedMotion } from "./use-reduced-motion";

const TAG =
  "pointer-events-none absolute top-2.5 rounded-md bg-black/50 px-3 py-1 text-xs font-semibold text-white transition-opacity min-[821px]:top-[18px] min-[821px]:text-[13px]";

/** One half of the file, laid out as object-cover would. */
const COVER =
  "absolute top-1/2 left-1/2 aspect-video h-full -translate-1/2 overflow-hidden min-[821px]:h-auto min-[821px]:w-[max(100cqw,177.78cqh)]";

/** Where the divider is before the page scrolls, with the code of the shader, and with the grading. */
const STOPS = [82, 34, 3] as const;

/**
 * The original footage and the finished shot, side by side at a divider. It moves
 * with the scroll until the reader takes it. Both are in one file, one above the
 * other, so they never drift apart.
 */
export default function PlateCompare({
  texts,
}: {
  texts: { picture: string; before: string; after: string; divider: string };
}) {
  const root = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  /** The original, over the finished shot as far as the divider. */
  const original = useRef<HTMLCanvasElement>(null);
  const [split, setSplit] = useState<number>(STOPS[1]);
  const splitRef = useRef(split);
  const taken = useRef(false);
  const reducedMotion = useReducedMotion();

  const move = (value: number) => {
    splitRef.current = value;
    setSplit(value);
  };
  useStageScroll((scrolled, pinned) => {
    if (taken.current || reducedMotion) return;
    const first = mix(STOPS[0], STOPS[1], smooth(pinned ? progress(scrolled, 0, 0.36) : scrolled));
    const value = mix(first, STOPS[2], pinned ? smooth(progress(scrolled, 0.48, 0.8)) : 0);
    if (Math.abs(value - splitRef.current) > 0.05) move(value);
  });

  useEffect(() => {
    const film = video.current;
    const picture = original.current;
    const context = picture?.getContext("2d");
    if (!root.current || !film || !picture || !context) return;

    let drawn = -1;
    const draw = () => {
      // The screen has more frames than the film.
      if (film.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || film.currentTime === drawn)
        return;
      drawn = film.currentTime;
      const width = film.videoWidth;
      const height = film.videoHeight / 2;
      if (picture.width !== width) {
        picture.width = width;
        picture.height = height;
      }
      context.drawImage(film, 0, 0, width, height, 0, 0, width, height);
      picture.style.visibility = "visible";
    };

    let frame = 0;
    const loop = () => {
      draw();
      frame = requestAnimationFrame(loop);
    };
    const visibility = new IntersectionObserver(
      ([entry]) => {
        cancelAnimationFrame(frame);
        if (!entry.isIntersecting) return;
        film.preload = "auto";
        if (reducedMotion) film.load();
        loop();
      },
      { rootMargin: "200px" },
    );
    visibility.observe(root.current);
    // The film itself is hidden, so the picture claims the screen for it.
    const stopWatching = watchVisiblePixels(root.current, (pixels, ratio) =>
      claimScreen(film, reducedMotion ? 0 : pixels, { ratio }),
    );
    return () => {
      cancelAnimationFrame(frame);
      visibility.disconnect();
      stopWatching();
      claimScreen(film, 0);
    };
  }, [reducedMotion]);

  return (
    <div
      ref={root}
      className="relative aspect-[16/11] w-full overflow-hidden min-[821px]:aspect-auto min-[821px]:size-full"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={landingAsset("silk.webp")}
        width={1600}
        height={900}
        alt={texts.picture}
        loading="lazy"
        className="size-full object-cover"
      />
      {/* The lower half of the file, a little larger, or the edge of the other one shows as a line. */}
      <div className={COVER}>
        <video
          ref={video}
          data-film="silk"
          {...filmSize("silk")}
          muted
          loop
          playsInline
          preload="none"
          aria-hidden="true"
          tabIndex={-1}
          className="pointer-events-none absolute top-[calc(-100%-1.7px)] -left-px h-auto w-[calc(100%+2px)] max-w-none"
        >
          {filmSources("silk").map((source) => (
            <source key={source.src} {...source} />
          ))}
        </video>
      </div>
      <div className="absolute inset-0" style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}>
        <div className={COVER}>
          <canvas ref={original} aria-hidden="true" className="invisible size-full" />
        </div>
      </div>
      {/* Neither has a name while nearly nothing of it shows. */}
      <span className={cn(TAG, "left-[var(--gutter)]", split < 9 && "opacity-0")}>
        {texts.before}
      </span>
      <span className={cn(TAG, "right-[var(--gutter)]", split > 91 && "opacity-0")}>
        {texts.after}
      </span>
      <input
        type="range"
        min={0}
        max={100}
        value={split}
        aria-label={texts.divider}
        onChange={(event) => {
          taken.current = true;
          move(event.target.valueAsNumber);
        }}
        className={cn(RANGE_SURFACE, "peer")}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 -ml-px w-0.5 bg-white peer-focus-visible:[&>svg]:ring-[3px] peer-focus-visible:[&>svg]:ring-ring"
        style={{ left: `${split}%` }}
      >
        <svg
          viewBox="0 0 44 44"
          fill="none"
          stroke="#000"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="absolute top-1/2 left-1/2 size-11 -translate-1/2 rounded-full bg-white"
        >
          <path d="M17 15l-7 7 7 7M27 15l7 7-7 7" />
        </svg>
      </div>
    </div>
  );
}
