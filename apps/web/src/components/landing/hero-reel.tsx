"use client";

import { Pause, Play, Volume2, VolumeX } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { filmPoster, filmSize, filmSources } from "./films";
import { type Playback, useAmbientVideo } from "./use-ambient-video";

/** Where each work begins in the reel, in seconds, and the section that shows it. */
const CUTS = [
  { key: "silk", at: 0, href: "#silk" },
  { key: "watch", at: 2.5, href: "#watch" },
  { key: "tokyo", at: 6, href: "#tokyo" },
  { key: "lyric", at: 9, href: "#lyric" },
  { key: "shadows", at: 11.5, href: "#shadows" },
  { key: "flowers", at: 15, href: "#flowers" },
  { key: "launch", at: 18, href: "#editor" },
] as const;
const DURATION = 23.5;
const COLUMNS = CUTS.map(({ at }, i) => `${(CUTS[i + 1]?.at ?? DURATION) - at}fr`).join(" ");

const BUTTON =
  "grid size-11 place-items-center rounded-lg text-lp-text transition-colors outline-none hover:bg-white/15 focus-visible:ring-[3px] focus-visible:ring-ring";

export interface HeroReelTexts {
  label: string;
  nav: string;
  play: string;
  pause: string;
  soundOn: string;
  soundOff: string;
  cuts: Record<(typeof CUTS)[number]["key"], string>;
}

/**
 * The opening film, with its own controls, and under it the works it is made of.
 * Their bars fill as the film plays, and each leads to the section about that work.
 */
export default function HeroReel({ texts }: { texts: HeroReelTexts }) {
  const film = useRef<HTMLVideoElement>(null);
  const cuts = useRef<HTMLElement>(null);
  const [playback, setPlayback] = useState<Playback>("auto");
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(true);
  useAmbientVideo(film, playback);

  useEffect(() => {
    const video = film.current;
    const links = cuts.current?.children;
    if (!video || !links) return;

    let frame = 0;
    const fill = () => {
      CUTS.forEach(({ at }, i) => {
        const length = (CUTS[i + 1]?.at ?? DURATION) - at;
        const part = Math.min(1, Math.max(0, (video.currentTime - at) / length));
        const link = links[i] as HTMLElement;
        link.style.setProperty("--progress", part.toFixed(3));
        link.toggleAttribute("data-current", part > 0 && part < 1);
      });
      frame = video.paused ? 0 : requestAnimationFrame(fill);
    };
    const start = () => {
      setPlaying(true);
      if (!frame) frame = requestAnimationFrame(fill);
    };
    const stop = () => setPlaying(false);
    video.addEventListener("play", start);
    video.addEventListener("pause", stop);

    // Sound does not follow the reader down the page.
    const visibility = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) setMuted(true);
    });
    visibility.observe(video);

    return () => {
      cancelAnimationFrame(frame);
      visibility.disconnect();
      video.removeEventListener("play", start);
      video.removeEventListener("pause", stop);
    };
  }, []);

  // React does not write `muted` to the element after the first render.
  useEffect(() => {
    if (film.current) film.current.muted = muted;
  }, [muted]);

  const togglePlay = () => {
    const video = film.current;
    if (!video) return;
    if (video.paused) {
      // If the browser refuses, the button goes on saying "play".
      video.play().catch(() => {});
      setPlayback("play");
    } else {
      video.pause();
      setPlayback("pause");
    }
  };
  const toggleSound = () => {
    const video = film.current;
    if (!video) return;
    if (muted) {
      // Written here as well: a browser only allows sound inside the press itself.
      video.muted = false;
      video.currentTime = 0;
      // If the browser refuses, the button goes on saying "play".
      video.play().catch(() => {});
      setPlayback("play");
    }
    setMuted(!muted);
  };

  return (
    <>
      <div className="relative">
        <video
          ref={film}
          poster={filmPoster("reel")}
          {...filmSize("reel")}
          muted
          loop
          playsInline
          preload="none"
          aria-label={texts.label}
          className="aspect-video h-auto w-full object-cover min-[821px]:aspect-auto min-[821px]:h-[max(50svh,calc(100svh-var(--nav)-292px))]"
        >
          {filmSources("reel").map((source) => (
            <source key={source.src} {...source} />
          ))}
        </video>
        <div className="absolute top-2 right-[var(--gutter)] flex rounded-lg bg-black/55 min-[821px]:top-3.5">
          {/* The names say what a press does, the speaker shows how it is now. */}
          <button
            type="button"
            className={BUTTON}
            aria-label={muted ? texts.soundOn : texts.soundOff}
            title={muted ? texts.soundOn : texts.soundOff}
            onClick={toggleSound}
          >
            {muted ? (
              <VolumeX size={20} aria-hidden="true" />
            ) : (
              <Volume2 size={20} aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            className={BUTTON}
            aria-label={playing ? texts.pause : texts.play}
            title={playing ? texts.pause : texts.play}
            onClick={togglePlay}
          >
            {playing ? (
              <Pause size={20} aria-hidden="true" />
            ) : (
              <Play size={20} aria-hidden="true" />
            )}
          </button>
        </div>
      </div>
      <nav
        ref={cuts}
        aria-label={texts.nav}
        className="grid gap-0.5 px-[var(--gutter)] pt-1 min-[821px]:gap-1"
        style={{ gridTemplateColumns: COLUMNS }}
      >
        {CUTS.map(({ key, href }) => (
          <a
            key={key}
            href={href}
            className="relative min-w-0 overflow-hidden pt-3 pb-2.5 text-[11px] leading-[1.35] tracking-[-0.03em] whitespace-nowrap text-lp-muted before:absolute before:inset-x-0 before:top-0 before:h-[3px] before:bg-white/20 after:absolute after:inset-x-0 after:top-0 after:h-[3px] after:origin-left after:scale-x-[var(--progress,0)] after:bg-lp-text hover:text-white data-current:text-white min-[821px]:text-[13px] min-[821px]:tracking-normal"
          >
            {texts.cuts[key]}
          </a>
        ))}
      </nav>
    </>
  );
}
