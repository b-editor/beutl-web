"use client";

import { useEffect, useRef } from "react";
import { cn } from "@beutl/core";
import type { FilmName } from "./films";
import { clamp, progress } from "./math";
import PlayingEditor from "./playing-editor";
import type { Screen } from "./screen-layout";
import { WINDOW } from "./window";
import styles from "./film-into-editor.module.css";

/** The view already moves with the first turn of the wheel, so it starts sooner than `smooth`. */
const ease = (t: number) => t * t * (3 - 2 * t);
/** Where the view moves. Elsewhere the style sheet leaves the editor in the column. */
const MOVES = "(min-width: 821px) and (prefers-reduced-motion: no-preference)";
/** The film fills the window until here, and the whole editor is shown from there on. */
const LEAVES = 0.12;
const ARRIVES = 0.78;

/**
 * A film that fills the window. While the page scrolls the view moves back, and
 * the film turns out to be the preview of the editor it was made in.
 */
export default function FilmIntoEditor({
  lang,
  film,
  screen,
  stillFrame,
  label,
  className,
}: {
  lang: string;
  film: FilmName;
  screen: Screen;
  stillFrame: number;
  label: string;
  className?: string;
}) {
  const track = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const camera = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const [outer, view, inner] = [track.current, stage.current, camera.current];
    if (!outer || !view || !inner) return;
    const moves = window.matchMedia(MOVES);
    let near = 1;
    let fixed: [number, number] = [0, 0];
    let frame = 0;

    const draw = () => {
      frame = 0;
      if (!moves.matches) return;
      const length = outer.offsetHeight - view.offsetHeight;
      const p = clamp(
        (view.getBoundingClientRect().top - outer.getBoundingClientRect().top) / length,
      );
      const e = ease(progress(p, LEAVES, ARRIVES));
      // Equal steps of the scroll are equal ratios of the size.
      const scale = near ** (1 - e);
      inner.style.transform = `translate(${fixed[0] * (1 - scale)}px,${fixed[1] * (1 - scale)}px) scale(${scale})`;
      inner.style.setProperty("--overlay", progress(e, 0.55, 0.85).toFixed(3));
    };
    const measure = () => {
      if (!moves.matches) {
        inner.removeAttribute("style");
        return;
      }
      const [W, H] = [view.clientWidth, view.clientHeight];
      const gutter = Number.parseFloat(getComputedStyle(view).paddingLeft);
      const width = Math.min(W - 2 * gutter, ((H - 40) * screen.width) / screen.height);
      const k = width / screen.width;
      const [left, top] = [(W - width) / 2, (H - screen.height * k) / 2];
      Object.assign(inner.style, { width: `${width}px`, left: `${left}px`, top: `${top}px` });
      const [x, y, w, h] = screen.picture.map((value) => value * k);
      near = Math.max(W / w, H / h);
      // The point that stays in place while the view moves from the picture to the editor.
      const from = [W / 2 - left - near * (x + w / 2), H / 2 - top - near * (y + h / 2)];
      fixed = [from[0] / (1 - near), from[1] / (1 - near)];
      draw();
    };
    const request = () => {
      if (!frame) frame = requestAnimationFrame(draw);
    };
    const size = new ResizeObserver(measure);
    size.observe(view);
    moves.addEventListener("change", measure);
    window.addEventListener("scroll", request, { passive: true });
    return () => {
      size.disconnect();
      moves.removeEventListener("change", measure);
      window.removeEventListener("scroll", request);
      cancelAnimationFrame(frame);
    };
  }, [screen]);

  return (
    <div ref={track} className={cn(styles.track, className)}>
      <div ref={stage} className={styles.stage}>
        <div ref={camera} className={styles.camera}>
          <div className={cn(WINDOW, styles.window)}>
            <PlayingEditor
              lang={lang}
              film={film}
              screen={screen}
              stillFrame={stillFrame}
              label={label}
              shared
            />
          </div>
        </div>
      </div>
    </div>
  );
}
