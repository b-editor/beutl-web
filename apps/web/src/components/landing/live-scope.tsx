"use client";

import { useEffect, useRef } from "react";
import { filmElement } from "./films";
import { SCREENS, partBox, placeIn } from "./screen-layout";
import ScreenWindow from "./screen-window";
import { drawVectorscope, drawWaveform } from "./scopes";
import { useFollowing, useOnScreen } from "./use-on-screen";

/** As often as the scopes of the app follow a film without being asked for more. */
const INTERVAL = 1 / 12;
/** Reading the film back takes Safari two frames, which shows while the page scrolls. */
const WHILE_SCROLLING = 1 / 2;

/** A scope of Beutl that measures the film above it, as it plays on this page. */
export default function LiveScope({
  lang,
  name,
  alt,
}: {
  lang: string;
  name: "waveform" | "vectorscope";
  alt: string;
}) {
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const waited = useRef(INTERVAL);
  const measured = useRef(-1);
  const scrolled = useRef(0);

  useEffect(() => {
    const scroll = () => {
      scrolled.current = performance.now();
    };
    window.addEventListener("scroll", scroll, { passive: true });
    return () => window.removeEventListener("scroll", scroll);
  }, []);

  useFollowing(root, "silk");
  useOnScreen(root, (passed) => {
    waited.current += passed;
    const film = filmElement("silk");
    const context = canvas.current?.getContext("2d");
    const interval = performance.now() - scrolled.current < 200 ? WHILE_SCROLLING : INTERVAL;
    if (waited.current < interval || !film || !context) return;
    if (film.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
    waited.current = 0;
    if (film.currentTime === measured.current) return;
    measured.current = film.currentTime;
    // The finished shot is the lower half of the film.
    const picture = [0, film.videoHeight / 2, film.videoWidth, film.videoHeight / 2] as const;
    (name === "waveform" ? drawWaveform : drawVectorscope)(context, film, picture);
  });

  const plot = SCREENS[name];
  return (
    <ScreenWindow ref={root} lang={lang} name={name} alt={alt}>
      <canvas
        ref={canvas}
        width={plot[2] * 2}
        height={plot[3] * 2}
        aria-hidden="true"
        className="absolute"
        style={placeIn(plot, partBox(name, lang))}
      />
    </ScreenWindow>
  );
}
