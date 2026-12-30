import type { CSSProperties, ReactNode, Ref } from "react";
import { cn } from "@beutl/core";
import { screenAsset } from "./films";
import { type Part, partBox } from "./screen-layout";
import { WINDOW } from "./window";
import styles from "./moving-screen.module.css";

/**
 * A part of a screen of Beutl in a window, as the shapes that the app wrote out.
 * Its children lie over it, and take their places in the app's own pixels.
 */
export default function ScreenWindow({
  ref,
  lang,
  name,
  alt,
  phone,
  rows,
  className,
  children,
  ...handlers
}: {
  ref?: Ref<HTMLDivElement>;
  lang: string;
  name: Part;
  alt: string;
  /** What fills the width of a phone: the left edge and the width in the app's pixels. */
  phone?: readonly [left: number, width: number];
  /** On a wide page, how much of the height is shown. */
  rows?: number;
  className?: string;
  children?: ReactNode;
  onPointerMove?: (event: React.PointerEvent<HTMLDivElement>) => void;
  onPointerDown?: (event: React.PointerEvent<HTMLDivElement>) => void;
  onPointerLeave?: () => void;
}) {
  const [x, , width, height] = partBox(name, lang);
  const [left, across] = phone ?? [x, width];
  return (
    <div
      ref={ref}
      role="img"
      aria-label={alt}
      className={cn(WINDOW, styles.part, className)}
      style={
        {
          "--ratio": width / (rows ?? height),
          "--screen-ratio": width / height,
          "--phone-ratio": across / height,
          "--phone-width": `${(width / across) * 100}%`,
          "--phone-left": `${((x - left) / across) * 100}%`,
        } as CSSProperties
      }
      {...handlers}
    >
      <div className={styles.screen}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={screenAsset(lang, `${name}.svg`)}
          width={width}
          height={height}
          alt=""
          loading="lazy"
        />
        {children}
      </div>
    </div>
  );
}
