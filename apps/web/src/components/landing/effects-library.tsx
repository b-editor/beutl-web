"use client";

import { type PointerEvent, useRef } from "react";
import { landingAsset } from "./films";
import { type Library, Tour, entryAt, entryBox, loadLibrary, overEntry } from "./library-tour";
import { partBox, placeIn } from "./screen-layout";
import ScreenWindow from "./screen-window";
import { useApproach, useOnScreen } from "./use-on-screen";

/** The app plays them at 24 frames per second. The page has every second one. */
const FRAMES_PER_SECOND = 12;
const COLUMNS = 8;
/** One round of an entry. */
const STAY = 2;
/** Effects that change much, each far from the one before. */
const STOPS = [2, 36, 10, 53, 27, 39, 19, 56, 38, 7, 41, 31];

/**
 * The effects of the library. The one under the pointer plays its picture, as in the
 * app, and without a pointer some of them play in turn.
 */
export default function EffectsLibrary({
  lang,
  name,
  alt,
  className,
}: {
  lang: string;
  name: "effects" | "effects-narrow";
  alt: string;
  className?: string;
}) {
  const root = useRef<HTMLDivElement>(null);
  const picture = useRef<HTMLDivElement>(null);
  const over = useRef<SVGSVGElement>(null);
  const library = useRef<Library>(null);
  /** The number of frames of each entry that has a picture, and the one it shows at rest. */
  const counts = useRef<Record<string, [count: number, first: number]>>({});
  const tour = useRef<Tour>(null);
  const box = partBox(name, lang);

  const show = () => {
    const { current: entries } = library;
    const group = over.current?.querySelector(":scope > g");
    if (!entries || !tour.current || !picture.current || !group) return;
    const { index } = tour.current;
    group.innerHTML = overEntry(entries, index);
    const { style } = picture.current;
    Object.assign(style, placeIn(entryBox(entries, index), box));
    const url = landingAsset(`ui/effects/${index}.webp`);
    style.backgroundImage = index in counts.current ? `url("${url}")` : "none";
    const [count] = counts.current[index] ?? [COLUMNS];
    style.backgroundSize = `${COLUMNS * 100}% ${Math.ceil(count / COLUMNS) * 100}%`;
  };

  useApproach(root, (signal) => {
    Promise.all([
      loadLibrary(lang, name, signal),
      fetch(landingAsset("ui/effects/effects.json"), { signal }).then((response) =>
        response.json(),
      ),
    ])
      .then(([entries, frames]) => {
        library.current = entries;
        counts.current = frames;
        over.current?.querySelector(":scope > defs")?.insertAdjacentHTML("beforeend", entries.defs);
        const { length } = entries.entries;
        tour.current = new Tour(
          STOPS.filter((stop) => stop < length),
          STAY,
        );
      })
      .catch((error: unknown) => {
        // The list is there without it, only standing still.
        if (!signal.aborted) console.error("[landing] could not load the effects:", error);
      });
  });
  const first = useRef(true);
  useOnScreen(
    root,
    (passed) => {
      if (!tour.current || !picture.current) return;
      if (tour.current.pass(passed) || first.current) show();
      first.current = false;
      const [count, start] = counts.current[tour.current.index] ?? [1, 0];
      const frame = (start + Math.floor(tour.current.seconds * FRAMES_PER_SECOND)) % count;
      const rows = Math.max(1, Math.ceil(count / COLUMNS) - 1);
      picture.current.style.backgroundPosition = `${((frame % COLUMNS) / (COLUMNS - 1)) * 100}% ${(Math.floor(frame / COLUMNS) / rows) * 100}%`;
    },
    0.05,
  );

  const point = (event: PointerEvent<HTMLDivElement>) => {
    const screen = root.current?.firstElementChild;
    if (!library.current || !tour.current || !screen) return;
    if (tour.current.point(entryAt(library.current, lang, name, screen, event))) show();
  };

  return (
    <ScreenWindow
      ref={root}
      lang={lang}
      name={name}
      alt={alt}
      className={className}
      onPointerMove={point}
      onPointerDown={point}
      onPointerLeave={() => tour.current?.leave()}
    >
      <div
        ref={picture}
        aria-hidden="true"
        className="absolute bg-no-repeat"
        // The corners of the app, which has 8 pixels of its own.
        style={{ borderRadius: `${800 / box[2]}cqw` }}
      />
      <svg ref={over} viewBox={box.join(" ")} aria-hidden="true">
        <defs />
        <g />
      </svg>
    </ScreenWindow>
  );
}
