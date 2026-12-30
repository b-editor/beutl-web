import type { ReactNode } from "react";
import { cn } from "@beutl/core";
import { Phrases } from "./lp-parts";

export const GUTTER = "px-[var(--gutter)]";
export const SECTION_GAP = "pt-[clamp(84px,11vw,168px)]";
/** Between a film and its text, and between the text and the screens. */
const BLOCK_GAP = "mt-[clamp(24px,3vw,44px)]";
const SCREENS_GAP = "mt-[clamp(28px,3.2vw,52px)]";
/** Anchors stop below the header of the site. */
export const ANCHOR = "scroll-mt-[var(--nav)]";

export const HEADING =
  "text-[clamp(28px,3.7vw,54px)] leading-[1.22] font-bold tracking-[-0.02em] text-balance [overflow-wrap:anywhere]";
export const BODY =
  "max-w-[34em] leading-[1.75] text-pretty text-lp-muted [overflow-wrap:anywhere]";

/** The heading on the left, the text beside it. On a phone they are stacked. */
export function SectionHead({
  title,
  text,
  below = false,
}: {
  title: string;
  text: string;
  /** Under a film rather than at the top of its section. */
  below?: boolean;
}) {
  return (
    <div
      className={cn(
        "grid gap-x-12 gap-y-4 min-[821px]:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] min-[821px]:items-end",
        GUTTER,
        below && BLOCK_GAP,
      )}
    >
      <h2 className={HEADING}>
        <Phrases text={title} />
      </h2>
      <p className={BODY}>{text}</p>
    </div>
  );
}

/** A heading and its text over a film, where the film was made darker. On a phone they are below it. */
export function StageText({
  title,
  text,
  minor = false,
  children,
}: {
  title: string;
  text: string;
  /** The second topic of a section. */
  minor?: boolean;
  children?: ReactNode;
}) {
  return (
    <>
      {minor ? (
        <h3 className="text-[clamp(20px,1.9vw,28px)] leading-[1.35] font-bold tracking-[-0.01em] [overflow-wrap:anywhere]">
          {title}
        </h3>
      ) : (
        <h2 className={HEADING}>
          <Phrases text={title} />
        </h2>
      )}
      <p className={cn(BODY, "mt-3 min-[821px]:text-lp-text/80")}>{text}</p>
      {children}
    </>
  );
}

export function Screens({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn(GUTTER, SCREENS_GAP, className)}>{children}</div>;
}
