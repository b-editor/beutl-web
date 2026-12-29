"use client";

import { useRef } from "react";
import { cn } from "@beutl/core";
import { type FilmName, filmPoster, filmSize, filmSources, filmStill } from "./films";
import { useAmbientVideo, useNear } from "./use-ambient-video";

/** A film that runs from edge to edge, silently and in a loop. */
export default function FilmVideo({
  film,
  label,
  className,
}: {
  film: FilmName;
  label: string;
  className?: string;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useAmbientVideo(ref);
  const near = useNear(ref);

  return (
    <video
      ref={ref}
      data-film={film}
      {...(near && filmStill(filmPoster(film)))}
      {...filmSize(film)}
      muted
      loop
      playsInline
      preload="none"
      aria-label={label}
      className={cn("aspect-video max-h-svh w-full object-cover", className)}
    >
      {filmSources(film).map((source) => (
        <source key={source.src} {...source} />
      ))}
    </video>
  );
}
