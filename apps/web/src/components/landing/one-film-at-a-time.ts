/*
  Of the films on screen, only the one that takes up the most of it plays. Two at
  once compete for the eye and for the decoder of a phone, and Chromium drops the
  whole page to 30 frames per second as soon as a second video plays, and leaves it
  there after both have stopped.

  A phone is so high that two films can be there almost whole. One that stands still
  then looks broken, so a second one plays as well.
*/

/** How a film shows somewhere on the page. */
interface Claim {
  pixels: number;
  /** How much of what shows it is on screen. */
  ratio: number;
  /** Only a panel that moves with the film, and not its picture. */
  panel: boolean;
}

const claims = new Map<HTMLVideoElement, Map<Element, Claim>>();
let first: HTMLVideoElement | null = null;
let second: HTMLVideoElement | null = null;
/** Another film has to be this much larger to take over, so that two do not alternate. */
const LEAD = 1.15;
/** A panel counts for less than a picture that would stand still. */
const PANEL = 0.4;
const PHONE = "(max-width: 820px)";
/** How much of a second film has to be on screen, to start and to go on. */
const STARTS = 0.6;
const STAYS = 0.45;

const claimsOf = (film: HTMLVideoElement) => [...(claims.get(film)?.values() ?? [])];
const pixelsOf = (film: HTMLVideoElement) =>
  claimsOf(film).reduce((sum, { pixels, panel }) => sum + pixels * (panel ? PANEL : 1), 0);
const isInView = (film: HTMLVideoElement) =>
  claimsOf(film).some(({ ratio, panel }) => !panel && ratio >= (film === second ? STAYS : STARTS));

/** The film with the most pixels. The one that has the place keeps it until another is clearly larger. */
function largest(films: HTMLVideoElement[], holder: HTMLVideoElement | null) {
  let best = holder && films.includes(holder) ? holder : null;
  let most = best ? pixelsOf(best) * LEAD : 0;
  for (const film of films) {
    const pixels = pixelsOf(film);
    if (pixels > most) {
      best = film;
      most = pixels;
    }
  }
  return best;
}

/**
 * Says how much of a film is visible, or of something that moves with it. A film with
 * nothing on screen gives up its place and stops.
 */
export function claimScreen(
  film: HTMLVideoElement,
  pixels: number,
  { on = film, ratio = 1, panel = false }: { on?: Element } & Partial<Omit<Claim, "pixels">> = {},
): void {
  const own = claims.get(film) ?? new Map<Element, Claim>();
  if (pixels > 0) own.set(on, { pixels, ratio, panel });
  else own.delete(on);
  if (own.size > 0) claims.set(film, own);
  else claims.delete(film);

  const before = [first, second];
  first = largest([...claims.keys()], first);
  second = window.matchMedia(PHONE).matches
    ? largest(
        [...claims.keys()].filter((other) => other !== first && isInView(other)),
        second,
      )
    : null;
  const playing = [first, second];
  for (const old of [...before, film]) {
    if (old && !playing.includes(old)) old.pause();
  }
  for (const next of playing) {
    if (!next?.paused) continue;
    // A refused play() leaves the poster up, which is the fallback anyway.
    next.play().catch(() => {});
  }
}

const STEPS = Array.from({ length: 21 }, (_, i) => i / 20);

/** Reports the visible pixels of an element whenever they change by a twentieth of it. */
export function watchVisiblePixels(
  element: Element,
  onChange: (pixels: number, ratio: number) => void,
): () => void {
  const observer = new IntersectionObserver(
    (entries) => {
      const { intersectionRect, intersectionRatio } = entries[entries.length - 1];
      onChange(intersectionRect.width * intersectionRect.height, intersectionRatio);
    },
    { threshold: STEPS },
  );
  observer.observe(element);
  return () => observer.disconnect();
}
