"use client";

import { type CSSProperties, useEffect, useRef } from "react";
import { cn } from "@beutl/core";
import { EditorTrack } from "./editor-track";
import {
  type FilmName,
  filmElement,
  filmSources,
  filmStill,
  landingAsset,
  screenAsset,
} from "./films";
import type { Screen } from "./screen-layout";
import { useAmbientVideo, useNear } from "./use-ambient-video";
import { useFollowing } from "./use-on-screen";
import { useMedia } from "./use-reduced-motion";
import styles from "./playing-editor.module.css";

export const screenStyle = ({ width, height, picture }: Screen) =>
  ({
    "--width": width,
    "--height": height,
    "--x": picture[0],
    "--y": picture[1],
    "--picture-width": picture[2],
    "--picture-height": picture[3],
  }) as CSSProperties;

/**
 * The editor with its preview playing. The screen is drawn from shapes that Beutl
 * itself wrote out, so it stays sharp at any size; only the picture is a video.
 */
export default function PlayingEditor({
  lang,
  film,
  name = film,
  screen,
  stillFrame,
  poster = landingAsset(`ui/${name}.webp`),
  label,
  className,
  shared = false,
}: {
  lang: string;
  film: FilmName;
  /** The name of the screen and of the track among the screens of the language. */
  name?: string;
  screen: Screen;
  /** The frame that the poster of the preview shows. */
  stillFrame: number;
  poster?: string;
  label: string;
  className?: string;
  /** On a phone the same film is above the editor. Then the preview shows that one, at the same moment. */
  shared?: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const overlay = useRef<SVGSVGElement>(null);
  const picture = useRef<HTMLCanvasElement>(null);
  const borrows = useMedia("(max-width: 820px)") && shared;
  useAmbientVideo(video, borrows ? "pause" : "auto", root);
  useFollowing(root, borrows ? film : undefined, true);
  const near = useNear(root);

  useEffect(() => {
    const element = borrows ? filmElement(film) : video.current;
    if (!root.current || !element || !overlay.current) return;
    const track = new EditorTrack(screenAsset(lang, `${name}.json`), element, overlay.current);
    const abort = new AbortController();
    const { signal } = abort;

    let frame = 0;
    let shown = false;
    let drawn = -1;
    const follow = () => {
      if (shown) {
        track.follow();
        const canvas = picture.current;
        if (canvas && element.currentTime !== drawn) {
          drawn = element.currentTime;
          canvas.getContext("2d")?.drawImage(element, 0, 0, canvas.width, canvas.height);
        }
      }
      frame = element.paused ? 0 : requestAnimationFrame(follow);
    };
    const start = () => {
      if (!frame) frame = requestAnimationFrame(follow);
    };
    element.addEventListener("play", start, { signal });
    if (!element.paused) start();
    const view = new IntersectionObserver((entries) => {
      shown = entries[entries.length - 1].isIntersecting;
    });
    view.observe(root.current);

    const near = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        near.disconnect();
        track
          .load(signal)
          .then(() => track.show(stillFrame))
          .catch((error: unknown) => {
            // The screen is complete without it, only standing still.
            if (!signal.aborted) console.error("[landing] could not load the track:", error);
          });
      },
      { rootMargin: "60% 0px" },
    );
    near.observe(root.current);

    return () => {
      abort.abort();
      near.disconnect();
      view.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [lang, name, film, stillFrame, borrows]);

  const { width, height } = screen;
  return (
    <div
      ref={root}
      role="img"
      aria-label={label}
      className={cn(styles.screen, className)}
      style={screenStyle(screen)}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={screenAsset(lang, `${name}.svg`)}
        width={width}
        height={height}
        alt=""
        loading="lazy"
      />
      {borrows ? (
        <canvas
          ref={picture}
          width={screen.picture[2]}
          height={Math.round(screen.picture[3])}
          style={near ? filmStill(poster).style : undefined}
        />
      ) : (
        <video ref={video} muted loop playsInline preload="none" {...(near && filmStill(poster))}>
          {filmSources(film).map((source) => (
            <source key={source.src} {...source} />
          ))}
        </video>
      )}
      <svg ref={overlay} viewBox={`0 0 ${width} ${height}`} aria-hidden="true" />
    </div>
  );
}
