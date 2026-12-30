"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@beutl/core";
import { filmPoster, filmSize, filmSources, filmStill } from "./films";
import { RANGE_SURFACE } from "./range-surface";
import { type Playback, useAmbientVideo, useNear } from "./use-ambient-video";

/** Stay clear of the end, where a seek would wrap to the first frame. */
const LAST = 0.02;

/** The light turns around the metal by itself until the reader takes it. */
export default function LightDial({ label, angleLabel }: { label: string; angleLabel: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  const wanted = useRef<number | null>(null);
  const [angle, setAngle] = useState(0);
  const [playback, setPlayback] = useState<Playback>("auto");
  useAmbientVideo(ref, playback);
  const near = useNear(ref);

  // Every frame of the film is one direction of the light, so showing an angle is a
  // seek. While one is under way only the newest angle is kept.
  const seek = () => {
    const video = ref.current;
    if (!video || wanted.current === null || video.seeking || !video.duration) return;
    const degrees = wanted.current;
    wanted.current = null;
    video.currentTime = Math.min(video.duration - LAST, (degrees / 360) * video.duration);
  };

  useEffect(() => {
    // The first drag may come before the film has been fetched.
    if (playback === "pause" && ref.current) ref.current.preload = "auto";
  }, [playback]);

  return (
    <div className="relative">
      <video
        ref={ref}
        {...(near && filmStill(filmPoster("light")))}
        {...filmSize("light")}
        muted
        loop
        playsInline
        preload="none"
        aria-label={label}
        onSeeked={seek}
        onLoadedMetadata={seek}
        onTimeUpdate={(event) => {
          const { currentTime, duration } = event.currentTarget;
          if (playback === "auto" && duration) setAngle((currentTime / duration) * 360);
        }}
        className="aspect-[16/10] w-full object-cover"
      >
        {filmSources("light").map((source) => (
          <source key={source.src} {...source} />
        ))}
      </video>
      <input
        type="range"
        min={0}
        max={360}
        value={Math.round(angle)}
        aria-label={angleLabel}
        aria-valuetext={`${Math.round(angle)}°`}
        onChange={(event) => {
          const value = event.target.valueAsNumber;
          setPlayback("pause");
          setAngle(value);
          wanted.current = value;
          seek();
        }}
        className={cn(RANGE_SURFACE, "peer")}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 peer-focus-visible:ring-[3px] peer-focus-visible:ring-ring peer-focus-visible:ring-inset"
      />
      <output
        aria-hidden="true"
        className="pointer-events-none absolute right-[var(--gutter)] bottom-4 rounded-md bg-black/60 px-3.5 py-1.5 text-sm font-semibold tabular-nums"
      >
        {angleLabel} {Math.round(angle)}°
      </output>
    </div>
  );
}
