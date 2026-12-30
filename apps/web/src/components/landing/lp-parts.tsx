import { Fragment } from "react";
import { cn } from "@beutl/core";

const LP_BUTTON =
  "inline-flex items-center justify-center gap-2 rounded-md border border-transparent px-4 py-2.5 text-sm font-medium transition-colors outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] [&>svg]:size-4 [&>svg]:shrink-0";

export const LP_BUTTON_PRIMARY = cn(
  LP_BUTTON,
  // White clears 4.5:1 on the dark primary; the shared off-white token does not.
  "bg-primary text-white hover:bg-primary/90",
);

export const LP_BUTTON_GHOST = cn(
  LP_BUTTON,
  "border-lp-border2 text-lp-text hover:bg-white/[0.06]",
);

export const LP_CTA_ROW = "mt-6 flex flex-wrap gap-3";

/** Both patterns below are built from this, so a new boundary is added once. */
const PHRASE_BOUNDARY_CHARS = "、。！？・";
const PHRASE_BOUNDARY = new RegExp(`[${PHRASE_BOUNDARY_CHARS}]`);
const PHRASE_SPLIT = new RegExp(`([${PHRASE_BOUNDARY_CHARS}|])`);

/**
 * Splits a headline at Japanese punctuation and at an explicit "|" marker, which
 * is itself never rendered. Each phrase is emitted as its own inline-block span,
 * so a headline normally wraps only between phrases.
 *
 * It is not a guarantee. A phrase wider than the line still breaks inside
 * itself, because the headline carries overflow-wrap: anywhere — without it a
 * long phrase would push the page sideways instead, which matters more here.
 *
 * Body copy gets none of this and is left to the browser's per-character CJK
 * breaking.
 */
function splitPhrases(text: string): string[] {
  const phrases: string[] = [];
  let current = "";
  const flush = () => {
    if (current) {
      phrases.push(current);
      current = "";
    }
  };

  const tokens = text.split(PHRASE_SPLIT).filter(Boolean);
  tokens.forEach((token, index) => {
    if (token === "|") {
      flush();
      return;
    }
    current += token;
    // Keep a run of punctuation on the phrase it closes, so that a line never
    // opens with a lone ？ or 、.
    const nextToken = tokens[index + 1] ?? "";
    if (PHRASE_BOUNDARY.test(token) && !PHRASE_BOUNDARY.test(nextToken)) {
      flush();
    }
  });
  flush();

  return phrases;
}

/** Kana, kanji, hanzi and full-width punctuation, which are written without spaces. */
const UNSPACED = /[\u3000-\u30ff\u4e00-\u9fff\uff00-\uffef]/u;

/** The phrases of a headline, each kept on one line where it fits. See splitPhrases. */
export function Phrases({ text }: { text: string }) {
  const phrases = splitPhrases(text);
  return phrases.map((phrase, index) => {
    // "|" only says where a line may end. On one line, most languages need a space there.
    const next = phrases[index + 1];
    const joined = !next || (UNSPACED.test(phrase.slice(-1)) && UNSPACED.test(next[0]));
    return (
      <Fragment key={`${index}-${phrase}`}>
        <span className="inline-block max-w-full">{phrase}</span>
        {joined ? null : " "}
      </Fragment>
    );
  });
}
