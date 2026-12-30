"use client";

import { useRef } from "react";
import { cn } from "@beutl/core";
import { Enter } from "./film-stage";
import { filmPoster, filmSize, filmSources, screenAsset } from "./films";
import { SCREENS, partBox, placeIn } from "./screen-layout";
import { useAmbientVideo, useNear } from "./use-ambient-video";
import { useOnScreen } from "./use-on-screen";

/** The picture of the film. Below it the file has what the previews on the nodes show, side by side. */
const PICTURE = { width: 1440, height: 810 };
const PREVIEW = { width: 360, height: 200 };
const FRAMES_PER_SECOND = 24;

/**
 * The print, and over it the node graph that makes it. The graph comes in the
 * direction in which it works, and gets darker ground where its nodes are close
 * together.
 */
export default function NodesFilm({
  lang,
  label,
  alt,
}: {
  lang: string;
  label: string;
  alt: string;
}) {
  const root = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  useAmbientVideo(video);
  const near = useNear(root);

  return (
    <div
      ref={root}
      className="relative aspect-[616/800] w-full overflow-hidden min-[821px]:aspect-auto min-[821px]:h-full"
    >
      {/* Covers the stage as object-cover would, but only with the upper part of the file. */}
      <div
        className="absolute top-1/2 left-1/2 aspect-video h-full -translate-1/2 overflow-hidden bg-cover min-[821px]:h-auto min-[821px]:w-[max(100cqw,177.78cqh)]"
        style={near ? { backgroundImage: `url("${filmPoster("print")}")` } : undefined}
      >
        {/* A little larger, or the edge of the part that is cut off shows as a line. */}
        <video
          ref={video}
          {...filmSize("print")}
          muted
          loop
          playsInline
          preload="none"
          aria-label={label}
          className="absolute top-0 -left-px h-auto w-[calc(100%+2px)] max-w-none"
        >
          {filmSources("print").map((source) => (
            <source key={source.src} {...source} />
          ))}
        </video>
      </div>
      <Enter
        way="shade"
        at={[0.04, 0.4]}
        className="absolute inset-0 bg-[linear-gradient(rgb(0_0_0/0.25),rgb(0_0_0/0.68)_22%,rgb(0_0_0/0.68)_74%,rgb(0_0_0/0.2))] min-[821px]:bg-[linear-gradient(to_right,rgb(0_0_0/0.75),rgb(0_0_0/0.55)_40%,transparent_90%),linear-gradient(to_top,rgb(0_0_0/0.85),transparent_42%)]"
      />
      <Enter way="sweep" at={[0.1, 0.72]} className="absolute inset-0">
        <Graph
          lang={lang}
          name="nodes"
          alt={alt}
          film={video}
          className="top-1/2 left-1/2 aspect-video w-[min(100cqw,177.78cqh)] -translate-1/2 max-[820px]:hidden"
        />
        <Graph
          lang={lang}
          name="nodes-narrow"
          alt={alt}
          film={video}
          className="inset-0 min-[821px]:hidden"
        />
      </Enter>
    </div>
  );
}

function Graph({
  lang,
  name,
  alt,
  film,
  className,
}: {
  lang: string;
  name: "nodes" | "nodes-narrow";
  alt: string;
  film: React.RefObject<HTMLVideoElement | null>;
  className: string;
}) {
  const root = useRef<HTMLDivElement>(null);
  const pictures = useRef<(HTMLCanvasElement | null)[]>([]);
  const strip = useRef<HTMLCanvasElement | null>(null);
  const drawn = useRef(-1);
  const box = partBox(name, lang);

  // The same frame as the film below, because it is in the same file.
  useOnScreen(
    root,
    () => {
      const { current: video } = film;
      if (!video || video.paused || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
      const frame = Math.floor(video.currentTime * FRAMES_PER_SECOND);
      if (frame === drawn.current) return;
      drawn.current = frame;
      const { width, height } = PREVIEW;
      const across = width * pictures.current.length;
      // Taking a picture from a video is slow, so all of them come out in one.
      strip.current ??= Object.assign(document.createElement("canvas"), { width: across, height });
      strip.current
        .getContext("2d")
        ?.drawImage(video, 0, PICTURE.height, across, height, 0, 0, across, height);
      pictures.current.forEach((canvas, index) => {
        canvas
          ?.getContext("2d")
          ?.drawImage(strip.current!, index * width, 0, width, height, 0, 0, width, height);
      });
    },
    0,
  );

  return (
    <div ref={root} role="img" aria-label={alt} className={cn("absolute", className)}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={screenAsset(lang, `${name}.svg`)}
        width={box[2]}
        height={box[3]}
        alt=""
        loading="lazy"
        className="absolute inset-0 size-full max-w-none [filter:drop-shadow(0_0_1.5px_#000)_drop-shadow(0_0_5px_#000)]"
      />
      {SCREENS.nodes[name][lang].map((place, index) => (
        <canvas
          key={index}
          ref={(canvas) => {
            pictures.current[index] = canvas;
          }}
          {...PREVIEW}
          aria-hidden="true"
          className="absolute"
          style={placeIn(place, box)}
        />
      ))}
    </div>
  );
}
