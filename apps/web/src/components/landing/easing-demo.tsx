"use client";

import { type PointerEvent, useRef } from "react";
import { EditorTrack } from "./editor-track";
import { Enter } from "./film-stage";
import stage from "./film-stage.module.css";
import { screenAsset } from "./films";
import { type Library, Tour, entryAt, loadLibrary, overEntry } from "./library-tour";
import { partBox } from "./screen-layout";
import ScreenWindow from "./screen-window";
import { useApproach, useOnScreen } from "./use-on-screen";

/** The app runs through an easing in this time, and then waits until the loop ends. */
const RUN = 1.2;
const LOOP = 1.7;
/** Easings that differ much, all of them in the rows that a wide page shows. */
const STOPS = [3, 8, 18, 1, 20, 22, 2, 6];

/**
 * The easings of the library, and the graph editor with the chosen one on its last
 * segment. The dot on the entry and the playhead run together.
 */
export default function EasingDemo({
  lang,
  graphAlt,
  listAlt,
}: {
  lang: string;
  graphAlt: string;
  listAlt: string;
}) {
  /** The layer of the stage that both of them are in. */
  const root = useRef<HTMLElement>(null);
  const curve = useRef<SVGSVGElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const over = useRef<SVGSVGElement>(null);
  const dot = useRef<SVGCircleElement>(null);
  const track = useRef<EditorTrack>(null);
  const library = useRef<Library>(null);
  const tour = useRef(new Tour(STOPS, 2 * LOOP));
  const marked = useRef(-1);

  const mark = () => {
    const { index } = tour.current;
    const entry = over.current?.querySelector(":scope > g");
    if (!entry || !library.current || index === marked.current) return;
    entry.innerHTML = overEntry(library.current, index);
    marked.current = index;
  };

  useApproach(root, (signal) => {
    if (!curve.current) return;
    const graph = new EditorTrack(screenAsset(lang, "graph.json"), null, curve.current);
    Promise.all([graph.load(signal), loadLibrary(lang, "easings", signal)])
      .then(([, entries]) => {
        graph.show(0);
        track.current = graph;
        library.current = entries;
        over.current?.querySelector(":scope > defs")?.insertAdjacentHTML("beforeend", entries.defs);
      })
      .catch((error: unknown) => {
        // Both are there without it, only standing still.
        if (!signal.aborted) console.error("[landing] could not load the easings:", error);
      });
  });
  useOnScreen(root, (passed) => {
    const points = library.current?.curves?.[tour.current.index];
    if (!track.current || !points || !dot.current) return;
    tour.current.pass(passed);
    mark();
    const run = Math.min(1, (tour.current.seconds % LOOP) / RUN);
    // The graph has two frames for each easing: the playhead at the start, and at the end.
    track.current.show(1 + 2 * tour.current.index + run);
    const at = run * (points.length - 1);
    const from = points[Math.floor(at)];
    const to = points[Math.ceil(at)];
    dot.current.setAttribute("cx", String(from[0] + (to[0] - from[0]) * (at % 1)));
    dot.current.setAttribute("cy", String(from[1] + (to[1] - from[1]) * (at % 1)));
    dot.current.setAttribute("r", "4");
  });

  const point = (event: PointerEvent<HTMLDivElement>) => {
    const screen = list.current?.firstElementChild;
    if (!library.current || !screen) return;
    tour.current.point(entryAt(library.current, lang, "easings", screen, event));
  };

  return (
    <>
      <Enter way="spring" at={[0.16, 0.62]} className={stage.first}>
        <ScreenWindow
          ref={(window) => {
            root.current = window?.closest<HTMLElement>(`.${stage.layer}`) ?? null;
          }}
          lang={lang}
          name="graph"
          alt={graphAlt}
        >
          <svg ref={curve} viewBox={partBox("graph", lang).join(" ")} aria-hidden="true" />
        </ScreenWindow>
      </Enter>
      <Enter way="spring" at={[0.28, 0.76]} className={stage.hover}>
        <ScreenWindow
          ref={list}
          lang={lang}
          name="easings"
          alt={listAlt}
          // Beside the low graph the list ends after a whole row.
          rows={515}
          onPointerMove={point}
          onPointerDown={point}
          onPointerLeave={() => tour.current.leave()}
        >
          <svg ref={over} viewBox={partBox("easings", lang).join(" ")} aria-hidden="true">
            <defs />
            <g />
            <circle ref={dot} r={0} fill="#4a7eee" />
          </svg>
        </ScreenWindow>
      </Enter>
    </>
  );
}
