import { Phrases } from "./lp-parts";

/** The text at the foot of a pinned scene: the title on the left, the rest on the right. */
export const CAPTION =
  "grid items-end gap-x-12 gap-y-2.5 px-[var(--gutter)] pt-5 pb-[clamp(22px,4svh,40px)] min-[821px]:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]";

export function CaptionText({
  as: Heading,
  title,
  text,
}: {
  as: "h2" | "h3";
  title: string;
  text: string;
}) {
  return (
    <>
      <Heading className="text-[clamp(26px,3vw,44px)] leading-[1.22] font-bold tracking-[-0.02em] text-balance [overflow-wrap:anywhere]">
        <Phrases text={title} />
      </Heading>
      <p className="max-w-[34em] leading-[1.75] text-pretty text-lp-muted [overflow-wrap:anywhere]">
        {text}
      </p>
    </>
  );
}
