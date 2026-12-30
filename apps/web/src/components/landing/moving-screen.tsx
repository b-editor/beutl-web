"use client";

import { useRef } from "react";
import { EditorTrack } from "./editor-track";
import { type FilmName, filmElement, screenAsset } from "./films";
import { type Part, partBox } from "./screen-layout";
import ScreenWindow from "./screen-window";
import { useApproach, useFollowing, useOnScreen } from "./use-on-screen";

/**
 * A part of a screen in use. It goes with a film of the page, or somebody works on
 * it in a loop. Everything that moves was drawn by Beutl itself while it was used.
 */
export default function MovingScreen({
  lang,
  name,
  alt,
  follows,
  stillAt = 0,
  phone,
}: {
  lang: string;
  name: Part;
  alt: string;
  follows?: FilmName;
  /** The second of the film that it shows before the film plays. */
  stillAt?: number;
  phone?: readonly [left: number, width: number];
}) {
  const root = useRef<HTMLDivElement>(null);
  const overlay = useRef<SVGSVGElement>(null);
  const track = useRef<EditorTrack>(null);
  const seconds = useRef(0);

  useFollowing(root, follows);
  useApproach(root, (signal) => {
    if (!overlay.current) return;
    const film = follows ? filmElement(follows) : null;
    const loading = new EditorTrack(screenAsset(lang, `${name}.json`), film, overlay.current);
    loading
      .load(signal)
      .then(() => {
        loading.showAt(stillAt);
        track.current = loading;
      })
      .catch((error: unknown) => {
        // The screen is there without it, only standing still.
        if (!signal.aborted) console.error("[landing] could not load the track:", error);
      });
  });
  useOnScreen(root, (passed) => {
    if (follows) {
      track.current?.follow();
      return;
    }
    if (!track.current) return;
    seconds.current += passed;
    track.current.play(seconds.current);
  });

  return (
    <ScreenWindow ref={root} lang={lang} name={name} alt={alt} phone={phone}>
      <svg ref={overlay} viewBox={partBox(name, lang).join(" ")} aria-hidden="true" />
    </ScreenWindow>
  );
}
