import { screenAsset } from "./films";
import type { Box, Part } from "./screen-layout";
import { partBox } from "./screen-layout";

/** What the entries of the library do under the pointer, as Beutl drew it. */
export interface Library {
  /** The picture of each entry, and which of `over` fits its size. */
  entries: [x: number, y: number, width: number, height: number, over: number][];
  /** What appears on an entry under the pointer, and where the example stood. */
  over: [markup: string, x: number, y: number][];
  defs: string;
  /** The curve of each easing, from its start to its end. */
  curves?: [x: number, y: number][][];
}

export async function loadLibrary(lang: string, name: Part, signal: AbortSignal): Promise<Library> {
  const response = await fetch(screenAsset(lang, `${name}.json`), { signal });
  return (await response.json()) as Library;
}

export const entryBox = (library: Library, index: number): Box => {
  const [x, y, width, height] = library.entries[index];
  return [x, y, width, height];
};

/** The ring and the buttons of an entry under the pointer. */
export function overEntry(library: Library, index: number): string {
  const [x, y, , , kind] = library.entries[index];
  const [markup, left, top] = library.over[kind];
  return `<g transform="translate(${x - left} ${y - top})">${markup}</g>`;
}

/** The entry at a place on the page, or -1. */
export function entryAt(
  library: Library,
  lang: string,
  name: Part,
  screen: Element,
  { clientX, clientY }: { clientX: number; clientY: number },
): number {
  const { left, top, width } = screen.getBoundingClientRect();
  const [x0, y0, across] = partBox(name, lang);
  const x = x0 + ((clientX - left) / width) * across;
  const y = y0 + ((clientY - top) / width) * across;
  return library.entries.findIndex(
    ([left, top, w, h]) => x >= left && x <= left + w && y >= top && y <= top + h,
  );
}

/** Goes through some entries by itself, until the reader points at one. */
export class Tour {
  index: number;
  /** Seconds since the entry was reached. */
  seconds = 0;
  private stop = 0;
  /** Seconds since the reader left, or null while the pointer is over an entry. */
  private left: number | null = Number.POSITIVE_INFINITY;

  constructor(
    private readonly stops: readonly number[],
    private readonly stay: number,
  ) {
    this.index = stops[0];
  }

  /** Lets time pass, and says whether another entry was reached. */
  pass(seconds: number): boolean {
    this.seconds += seconds;
    if (this.left === null) return false;
    this.left += seconds;
    if (this.seconds < this.stay || this.left < 1) return false;
    this.stop = (this.stop + 1) % this.stops.length;
    this.go(this.stops[this.stop]);
    return true;
  }

  /** The pointer is over this entry, or over none. Says whether another entry was reached. */
  point(index: number): boolean {
    if (index < 0) {
      this.left ??= 0;
      return false;
    }
    this.left = null;
    if (index === this.index) return false;
    this.go(index);
    return true;
  }

  leave(): void {
    this.left ??= 0;
  }

  private go(index: number): void {
    this.index = index;
    this.seconds = 0;
  }
}
